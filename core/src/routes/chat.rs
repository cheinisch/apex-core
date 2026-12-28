//! Chat-Antworten laufen als Hintergrund-Job im Core: Der Job läuft weiter, auch wenn die Oberfläche
//! die Verbindung schließt (Seitenwechsel, zugeklappter Browser). Die Oberfläche hängt sich per
//! Server-Sent-Events an und kann jederzeit den bisherigen Stand nachholen (`snapshot`).

use crate::agent_status::begin_run;
use crate::agents::comm::{run_comm_tool, Delivered};
use crate::agents::ops::run_ops_tool;
use crate::agents::price::run_price_tool;
use crate::agents::specialists::{run_specialist_agent, run_specialist_tool, Origin};
use crate::agents::supervisor::run_supervisor_tool;
use crate::auth::is_bearer;
use crate::briefing::BRIEFING_CHAT_ID;
use crate::cards::{stock_block, weather_blocks};
use crate::chat_notify::notify_chat_reply;
use crate::files::save_long_code;
use crate::mcp_client;
use crate::memory::search::search_memories;
use crate::memory_agent::review_exchange;
use crate::news_intent::{is_news_question, news_follow_up};
use crate::ollama::{capabilities, chat_stream, suggest_title, ChatRequest, Piece};
use crate::project_store::{description, get_project};
use crate::prompts::{CHAT_TOOL_RULES, ORIGIN_HINT};
use crate::scheduled_messages::{is_delayed_send, is_delayed_work, schedule_message, Kind};
use crate::settings_store::{self, assistant_name};
use crate::timezone::{app_timezone, app_tz, long_de};
use crate::tools::{run_tool, weather_tool, write_code, TOOLS};
use crate::util::*;
use crate::{db, memory_store, ollama, profile_store, re};
use axum::body::Body;
use axum::extract::Path;
use axum::http::HeaderMap;
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use parking_lot::Mutex;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::Arc;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio_util::sync::CancellationToken;

pub fn router() -> Router {
    Router::new().route("/chat/{id}", post(start)).route("/chat/{id}/stop", post(stop)).route("/chat/{id}/stream", get(stream))
}

struct Subscriber {
    id: String,
    send: UnboundedSender<Value>,
    /// Zuschauer mit Bearer-Token (App, CLI): Sie folgen der Antwort gerade selbst.
    app: bool,
}

struct State {
    /// `sending`, `thinking`, `answering` oder `tools`.
    phase: &'static str,
    text: String,
    /// Denk-Text der laufenden Runde; nur live gezeigt, nie gespeichert, leer sobald die Antwort beginnt.
    thinking: String,
    subscribers: Vec<Subscriber>,
}

struct Job {
    conversation: String,
    cancel: CancellationToken,
    state: Mutex<State>,
}

static JOBS: Mutex<BTreeMap<String, Arc<Job>>> = Mutex::new(BTreeMap::new());

/// Phase eines laufenden Jobs (irgendeines Gesprächs) – für die Modell-Anzeige.
pub fn active_phase() -> &'static str {
    JOBS.lock().values().next().map_or("idle", |j| j.state.lock().phase)
}

impl Job {
    fn emit(&self, event: Value) {
        self.state.lock().subscribers.retain(|s| s.send.send(event.clone()).is_ok());
    }
    fn set_phase(&self, phase: &'static str) {
        if std::mem::replace(&mut self.state.lock().phase, phase) != phase {
            self.emit(json!({ "type": "phase", "phase": phase }));
        }
    }
    /// Text an die Antwort hängen und live zeigen.
    fn token(&self, text: &str) {
        self.state.lock().text.push_str(text);
        self.emit(json!({ "type": "token", "text": text }));
    }
    /// Zeile für den laufenden Stand; mit Abstand, wenn schon Text da ist.
    fn note(&self, line: &str) {
        let text = &mut self.state.lock().text;
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(line);
    }
    /// Hinweis für die Oberfläche (z. B. Werkzeuge nicht verfügbar) – erscheint im Stream, nicht in der Antwort.
    fn notice(&self, message: &str) {
        self.note(&format!("ℹ {message}"));
        self.emit(json!({ "type": "notice", "message": message }));
    }
}

fn insert_message(conversation: &str, role: &str, content: &str, model: Option<&str>) -> Res<()> {
    db::run(
        "INSERT INTO messages (id, conversation_id, role, content, model, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        params![uuid(), conversation, role, content, model, now_iso()],
    )?;
    Ok(())
}

/// Die neuesten Nachrichten, in zeitlicher Reihenfolge.
fn history_for(conversation: &str) -> Res<Vec<Value>> {
    // Der Briefing-Chat wächst täglich: Dem Modell reichen die letzten Berichte samt Rückfragen.
    let limit = if conversation == BRIEFING_CHAT_ID { 12 } else { 200 };
    db::rows(
        "SELECT role, content FROM (SELECT role, content, created_at FROM messages
           WHERE conversation_id = ? AND role IN ('user','assistant') ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC",
        params![conversation, limit],
        |r| Ok(json!({ "role": r.get::<_, String>(0)?, "content": r.get::<_, String>(1)? })),
    )
}
/// Inhalt der letzten Nachricht einer Rolle.
fn last_of<'a>(history: &'a [Value], role: &str) -> &'a str {
    history.iter().rev().find(|m| m["role"] == json!(role)).and_then(|m| m["content"].as_str()).unwrap_or("")
}

/// Feste Regeln des Cores, stehen immer vor dem Systemprompt des Nutzers.
fn chat_rules(tools_on: bool) -> String {
    // Ohne aktuelle Zeit rät das Modell Fälligkeiten und Wochentage.
    let now = long_de(now_ms(), app_tz());
    let base = format!("Du heißt {}. Jetzt ist {now} Uhr (Zeitzone {}). Antworte immer auf Deutsch.", assistant_name(), app_timezone());
    if tools_on {
        format!("{base} {CHAT_TOOL_RULES}")
    } else {
        base
    }
}

/// „Wissen über mich“ für den Systemprompt; nur wenn in den Einstellungen eingeschaltet.
fn profile_block() -> String {
    match profile_store::for_prompt().as_str() {
        "" => String::new(),
        p => format!("Wissen über den Nutzer (vom Nutzer selbst gepflegt; nutze es nur, wenn es zur Frage passt):\n{}", cut(p, 6000)),
    }
}

/// Projekt des Chats.
fn project_of(conversation: &str) -> Res<Option<String>> {
    Ok(db::row("SELECT project_id FROM conversations WHERE id = ?", [conversation], |r| r.get(0))?.flatten())
}

/// Projekt und Erinnerungen für den Systemprompt: die globalen plus die des Projekts. Die Erinnerungen, die zur
/// letzten Nutzernachricht passen, stehen vorn (Gedächtnissuche), danach die neuesten. Begrenzt auf 4 000 Zeichen.
async fn context_block(conversation: &str, user_text: &str) -> Res<String> {
    let pid = project_of(conversation)?;
    let mut parts = vec![];
    if let Some(p) = pid.as_deref().map(get_project).transpose()?.flatten() {
        let d = description(&p.id);
        let d = if d.is_empty() { d } else { format!(" Beschreibung: {}", cut(&d, 2000)) };
        parts.push(format!("Der Chat gehört zum Projekt „{}“ (Status: {}).{d}", p.name, p.status));
    }
    let all = memory_store::list();
    let in_scope = |m: &memory_store::Memory| m.project_id.is_none() || m.project_id == pid;
    let relevant = search_memories(user_text, &all, 8, in_scope).await.unwrap_or_default();
    let rest = all.iter().filter(|m| in_scope(m) && !relevant.iter().any(|r| r.id == m.id));
    let mut lines: Vec<String> = vec![];
    let mut size = 0;
    for m in relevant.iter().chain(rest).take(30) {
        let line = format!("- {}: {}", m.title, cut(&m.content, 300));
        if size + len(&line) > 4000 {
            break;
        }
        size += len(&line) + 1;
        lines.push(line);
    }
    if !lines.is_empty() {
        parts.push(format!("Erinnerungen des Nutzers (nutze sie nur, wenn sie zur Frage passen):\n{}", lines.join("\n").trim_end()));
    }
    Ok(parts.join("\n\n"))
}

/// Fertige Antwort einer Firecrawl-Recherche; leer, wenn die Suche scheiterte oder über Vane lief.
fn research_answer(content: &str) -> String {
    let v: Value = serde_json::from_str(content).unwrap_or(Value::Null);
    if v["provider"] == json!("firecrawl") {
        text(&v, "answer")
    } else {
        String::new()
    }
}

/// Quellen aus Recherche-Ergebnissen als Markdown-Liste; wird unter die Antwort gehängt.
fn sources_block(sources: &[(String, String)]) -> String {
    let lines: Vec<String> = sources
        .iter()
        .take(6)
        .map(|(title, url)| {
            let title = squash(&(if title.is_empty() { url } else { title }).replace(['[', ']'], ""));
            // Klammern und Leerzeichen kodieren, sonst endet der Markdown-Link mitten in der Adresse.
            let url = re!(r"\s").replace_all(&url.replace('(', "%28").replace(')', "%29"), "%20").into_owned();
            format!("- [{}]({url})", if title.is_empty() { &url } else { &title })
        })
        .collect();
    format!("\n\n**Quellen**\n{}", lines.join("\n"))
}

/// Was der Nutzer für diese Antwort gewählt hat.
struct Options {
    model: String,
    thinking: bool,
    /// `low`, `medium` oder `high`.
    effort: String,
    system_prompt: String,
    tools_on: bool,
    origin: Option<Origin>,
}

/// Was sich während einer Antwort ansammelt und am Ende an den Text gehängt wird.
#[derive(Default)]
struct Collected {
    sources: Vec<(String, String)>,
    /// Aus diesem Chat verschickte Meldungen.
    sent: Vec<Delivered>,
    /// Code aus dem Programmier-Agenten.
    code: Vec<String>,
    /// Karten, als Codeblock `stock` bzw. `weather`.
    stocks: Vec<Value>,
    weather: Vec<Value>,
}

/// Führt einen Werkzeugaufruf des Modells aus; das Ergebnis geht zurück ans Modell.
async fn call_tool(name: &str, args: &Value, conversation: &str, last_user: &str, origin: Option<Origin>, c: &mut Collected) -> String {
    let use_instead = |hint: &str| json!({ "error": hint }).to_string();
    match name {
        n if n.starts_with("mcp__") => mcp_client::call(n, args).await,
        "schedule_task" => schedule_message(args, conversation, Kind::Task),
        "schedule_message" | "create_planner_task" if is_delayed_work(last_user) => {
            use_instead("Dafür muss später etwas nachgesehen werden: nutze schedule_task.")
        }
        "schedule_message" => schedule_message(args, conversation, Kind::Text),
        // Sonst käme die Nachricht sofort bzw. nur als „Aufgabe fällig“ an.
        "ask_comm_agent" | "create_planner_task" if is_delayed_send(last_user) => {
            use_instead("Das ist eine Nachricht für später: nutze schedule_message.")
        }
        "write_code" => {
            let (reply, markdown) = write_code(args).await;
            c.code.extend(markdown);
            reply
        }
        "get_weather" => {
            let (reply, card) = weather_tool(args).await;
            c.weather.extend(card);
            reply
        }
        "ask_supervisor" => run_supervisor_tool(args).await,
        "ask_ops_agent" => run_ops_tool(args).await,
        "ask_price_agent" => run_price_tool(args).await,
        "ask_comm_agent" => run_comm_tool(args, conversation, &mut c.sent).await,
        "research" => {
            let reply = run_tool(name, args).await;
            let v: Value = serde_json::from_str(&reply).unwrap_or(Value::Null);
            for s in v["sources"].as_array().into_iter().flatten() {
                let url = s["url"].as_str().unwrap_or("");
                if re!("^https?://").is_match(url) && !c.sources.iter().any(|x| x.1 == url) {
                    c.sources.push((s["title"].as_str().unwrap_or("").into(), url.into()));
                }
            }
            reply
        }
        _ => match run_specialist_tool(name, args, &mut c.stocks, &mut c.weather, origin).await {
            Some(reply) => reply,
            None => run_tool(name, args).await,
        },
    }
}

/// Erzeugt die Antwort: Nachrichten-Abkürzung, dann Runden aus Modell und Werkzeugen. `full` ist der gespeicherte Text.
async fn answer(job: &Job, o: &Options, base: &str, full: &mut String, c: &mut Collected) -> Res<()> {
    let history = history_for(&job.conversation)?;
    let last_user = last_of(&history, "user").to_string();
    let system: Vec<String> = [
        chat_rules(o.tools_on),
        re!(r"\bApex\b").replace_all(&o.system_prompt, regex::NoExpand(&assistant_name())).into_owned(),
        profile_block(),
        context_block(&job.conversation, &last_user).await?,
        o.origin.map_or("", |_| ORIGIN_HINT).into(),
    ]
    .into_iter()
    .filter(|p| !p.is_empty())
    .collect();
    let mut convo = vec![json!({ "role": "system", "content": system.join("\n\n") })];
    convo.extend(history.iter().cloned());

    // Denken gilt bis zum ersten Werkzeugaufruf; danach läuft die Antwort ohne Denken weiter.
    let mut think = o.thinking;
    let waiting = |think: bool| if think { "thinking" } else { "sending" };
    job.set_phase(waiting(think));

    // Eindeutige Nachrichtenfrage: direkt an den News-Agenten, ohne dass das Modell ihn wählen muss (kleine Modelle
    // tun das oft nicht). Seine Antwort geht unverändert in den Chat; scheitert er, antwortet das Modell wie gewohnt.
    // Auch Folgefragen zu einer eben gezeigten Nachrichtenliste („fasse alles zusammen“) gehen an ihn.
    let news = (o.tools_on && settings_store::enabled("newsShortcut"))
        .then(|| if is_news_question(&last_user) { Some(last_user.clone()) } else { news_follow_up(&last_user, last_of(&history, "assistant")) })
        .flatten();
    if let Some(query) = news {
        job.set_phase("tools");
        job.emit(json!({ "type": "tool", "names": "ask_news_agent" }));
        match run_specialist_agent("news", &query, None).await {
            Ok(r) => {
                let reply = text(&r, "answer");
                if !reply.is_empty() {
                    job.set_phase("answering");
                    full.push_str(&reply);
                    job.token(&reply);
                    return Ok(());
                }
            }
            Err(_) if job.cancel.is_cancelled() => return fail("abgebrochen"),
            Err(e) => job.notice(&format!("News-Agent nicht erreichbar ({}) – das Modell antwortet ohne.", cut(&e.0, 160))),
        }
        job.set_phase(waiting(think));
    }

    // Modell ohne Werkzeug-Unterstützung: gar nicht erst Werkzeuge anbieten, sondern das klar sagen.
    // Ältere Ollama-Versionen liefern keine Fähigkeiten – dann bleiben Werkzeuge an.
    let mut use_tools = o.tools_on;
    if use_tools {
        let caps = capabilities(base, &o.model).await;
        if !caps.is_empty() && !caps.iter().any(|c| c == "tools") {
            use_tools = false;
            job.notice(&format!("{} unterstützt keine Werkzeuge – ohne Werkzeuge geantwortet.", o.model));
        }
    }

    // Bis zu 4 Runden Modell → Werkzeug → Modell, danach eine letzte ohne Werkzeuge, damit das Modell das Ergebnis
    // zusammenfasst. Kennt Ollama das Modell nicht als werkzeugfähig, meldet es einen Fehler – dann ohne erneut versuchen.
    let mut started = false;
    let mut round = 0;
    let mut tools = TOOLS.clone();
    if use_tools {
        tools.extend(mcp_client::tools().await);
    }
    while round < 5 {
        let mut round_text = String::new();
        let req = ChatRequest {
            model: &o.model,
            messages: &convo,
            tools: (use_tools && round < 4).then_some(tools.as_slice()),
            think: if think { json!(o.effort) } else { json!(false) },
        };
        let result = chat_stream(base, req, &job.cancel, |piece| match piece {
            Piece::Thinking(t) => {
                job.state.lock().thinking.push_str(t);
                job.emit(json!({ "type": "thinking", "text": t }));
            }
            Piece::Token(t) => {
                if !std::mem::replace(&mut started, true) {
                    job.state.lock().thinking.clear();
                    job.set_phase("answering");
                }
                round_text.push_str(t);
                full.push_str(t);
                job.token(t);
            }
        })
        .await;
        let calls = match result {
            Ok(a) => a.tool_calls,
            Err(e) if use_tools && !job.cancel.is_cancelled() && re!("(?i)tool").is_match(&e.0) => {
                use_tools = false;
                job.notice(&format!("Werkzeuge nicht verfügbar ({}) – ohne Werkzeuge erneut.", cut(&e.0, 160)));
                continue; // zählt nicht als Runde
            }
            Err(e) => return Err(e),
        };
        if calls.is_empty() {
            return Ok(());
        }

        job.state.lock().thinking.clear();
        job.set_phase("tools");
        think = false;
        let names: Vec<&str> = calls.iter().map(|c| c["function"]["name"].as_str().unwrap_or("")).collect();
        let list = names.join(", ");
        job.note(&format!("🔧 {list} …"));
        job.emit(json!({ "type": "tool", "names": list }));

        let mut results = vec![];
        for (call, name) in calls.iter().zip(&names) {
            let content = call_tool(name, &call["function"]["arguments"], &job.conversation, &last_user, o.origin, c).await;
            results.push(json!({ "role": "tool", "content": content }));
        }
        // Eine Recherche allein geht unverändert in den Chat: kleine Modelle kürzen die Antwort sonst oder „korrigieren“
        // sie mit veraltetem Wissen. Vane-Antworten können englisch sein, sie formuliert weiter das Modell.
        if names == ["research"] {
            let direct = research_answer(results[0]["content"].as_str().unwrap_or(""));
            if !direct.is_empty() {
                if !full.is_empty() {
                    full.push_str("\n\n");
                }
                full.push_str(&direct);
                job.set_phase("answering");
                job.token(&format!("\n\n{direct}"));
                return Ok(());
            }
        }
        convo.push(json!({ "role": "assistant", "content": round_text, "tool_calls": calls }));
        convo.extend(results);
        job.set_phase("sending");
        round += 1;
    }
    fail("Zu viele Werkzeugaufrufe in Folge – abgebrochen.")
}

/// Hängt Karten, Code, Quellen und Dateihinweise an eine gelungene Antwort.
fn attach(job: &Job, full: &mut String, c: &Collected) -> Res<()> {
    let mut add = |part: String| {
        full.push_str(&part);
        job.token(&part);
    };
    for card in weather_blocks(&json!(c.weather)) {
        add(format!("\n\n{card}"));
    }
    if !c.stocks.is_empty() {
        add(format!("\n\n{}", stock_block(&c.stocks)));
    }
    for md in &c.code {
        add(format!("\n\n{md}"));
    }
    if !c.sources.is_empty() {
        add(sources_block(&c.sources));
    }
    let saved = save_long_code(&job.conversation, full)?;
    if !saved.is_empty() {
        let part = format!("\n\n{}", saved.iter().map(|p| format!("Datei gespeichert: `{p}`")).collect::<Vec<_>>().join("\n\n"));
        full.push_str(&part);
        job.token(&part);
    }
    Ok(())
}

/// Titel erzeugen, wenn das Gespräch noch keinen hat (erste Frage).
async fn ensure_title(conversation: &str, base: &str, model: &str) -> Res<()> {
    let title: Option<String> = db::row("SELECT title FROM conversations WHERE id = ?", [conversation], |r| r.get(0))?;
    if title.as_deref() != Some("") {
        return Ok(());
    }
    let history = history_for(conversation)?;
    let question = history.iter().find(|m| m["role"] == json!("user")).map(|m| text(m, "content")).unwrap_or_default();
    if !question.is_empty() {
        let title = suggest_title(base, model, &question).await.unwrap_or_else(|| cut(&question, 60).into());
        db::run("UPDATE conversations SET title = ? WHERE id = ?", params![title, conversation])?;
    }
    Ok(())
}

async fn run_job(job: &Job, o: &Options) -> Res<()> {
    let base = ollama::url();
    let id = &job.conversation;
    let (mut full, mut c) = (String::new(), Collected::default());
    let mut result = answer(job, o, &base, &mut full, &mut c).await;
    // Verschickte Meldungen stehen auch dann im Chat, wenn danach etwas schiefging.
    for m in &c.sent {
        let part = format!("\n\n📨 **{}**\n\n{}", m.title, m.text);
        full.push_str(&part);
        job.token(&part);
    }
    if result.is_ok() {
        result = attach(job, &mut full, &c);
    }
    // Vom Nutzer gestoppt: der bisherige Text wird trotzdem gespeichert, kein Fehler.
    let stopped = job.cancel.is_cancelled();
    let error = result.err().filter(|_| !stopped);

    if !full.is_empty() {
        insert_message(id, "assistant", &full, Some(&o.model))?;
    }
    // Gedächtnis-Agent: prüft den Austausch im Hintergrund, blockiert die Oberfläche nicht.
    if !full.is_empty() && error.is_none() && settings_store::enabled("autoMemory") {
        let asked = last_of(&history_for(id)?, "user").trim().to_string();
        if !asked.is_empty() {
            tokio::spawn(review_exchange(asked, full.clone(), project_of(id)?));
        }
    }
    if let Some(e) = &error {
        insert_message(id, "error", &e.0, None)?;
        job.emit(json!({ "type": "error", "message": e.0 }));
    }
    ensure_title(id, &base, &o.model).await?;

    // Antwort melden, wo sie niemand sieht (Browser oder App); nicht bei Fehler oder Abbruch.
    // Ging aus diesem Chat schon eine Meldung ans Handy, keine zweite hinterher.
    let pushed = c.sent.iter().any(|m| m.push.as_ref().is_some_and(|p| p.sent > 0));
    if !full.is_empty() && error.is_none() && !pushed && !stopped {
        let app = job.state.lock().subscribers.iter().any(|s| s.app);
        let id = id.clone();
        tokio::spawn(async move {
            if let Err(e) = notify_chat_reply(&id, &full, app).await {
                eprintln!("Chat-Meldung fehlgeschlagen: {e}");
            }
        });
    }
    Ok(())
}

/// Beendet den Job in jedem Fall, auch nach einem Absturz: Sonst bliebe das Gespräch gesperrt.
struct Finish(Arc<Job>);
impl Drop for Finish {
    fn drop(&mut self) {
        JOBS.lock().remove(&self.0.conversation);
        self.0.emit(json!({ "type": "done" }));
        self.0.state.lock().subscribers.clear();
    }
}

/// `location` aus der Anfrage; 400 bei ungültigen Angaben.
fn parse_location(b: &Value) -> Result<Option<Origin>, ApiError> {
    let Some(l) = b.get("location") else { return Ok(None) };
    match (l["lat"].as_f64(), l["lon"].as_f64()) {
        (Some(lat), Some(lon)) if lat.abs() <= 90.0 && lon.abs() <= 180.0 => Ok(Some(Origin { lat, lon })),
        _ => Err(bad(400, "location braucht gültige Werte lat und lon")),
    }
}

/// Startet eine Antwort auf die Nachricht `text` im Gespräch `:id` (läuft im Hintergrund weiter).
async fn start(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    if db::row("SELECT 1 FROM conversations WHERE id = ?", [&id], |_| Ok(()))?.is_none() {
        return Err(bad(404, "Unterhaltung nicht gefunden"));
    }
    if JOBS.lock().contains_key(&id) {
        return Err(bad(409, "Für dieses Gespräch läuft bereits eine Antwort"));
    }
    let question = text(&b, "text");
    if question.is_empty() {
        return Err(bad(400, "text ist erforderlich"));
    }
    let s = settings_store::read();
    // Aufwand und Denken können pro Nachricht überschrieben werden (die App speichert sie auf dem Gerät).
    let effort = match b.get("effort") {
        Some(Value::String(e)) if ["low", "medium", "high"].contains(&e.as_str()) => e.clone(),
        Some(_) => return Err(bad(400, "effort muss low, medium oder high sein")),
        None => s["effort"].as_str().filter(|e| ["low", "high"].contains(e)).unwrap_or("medium").into(),
    };
    let thinking = match b.get("thinking") {
        Some(Value::Bool(t)) => *t,
        Some(_) => return Err(bad(400, "thinking muss true oder false sein")),
        None => s["thinking"] != json!(false),
    };
    let origin = parse_location(&b)?;
    if ollama::url().is_empty() {
        return Err(bad(400, "Keine Ollama-Adresse hinterlegt"));
    }
    let own = text(&b, "model");
    let options = Options {
        model: if own.is_empty() { s["model"].as_str().unwrap_or("").into() } else { own },
        thinking,
        effort,
        system_prompt: s["systemPrompt"].as_str().unwrap_or("").into(),
        tools_on: b["tools"] != json!(false), // CLI kann Werkzeuge abschalten
        origin,
    };
    if options.model.is_empty() {
        return Err(bad(400, "Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren."));
    }

    insert_message(&id, "user", &question, None)?;
    let state = State { phase: "sending", text: String::new(), thinking: String::new(), subscribers: vec![] };
    let job = Arc::new(Job { conversation: id.clone(), cancel: CancellationToken::new(), state: Mutex::new(state) });
    JOBS.lock().insert(id, job.clone());
    let run = begin_run("orchestrator", "Chat-Antwort");
    tokio::spawn(async move {
        let done = Finish(job.clone());
        let result = run_job(&job, &options).await;
        if let Err(e) = &result {
            eprintln!("Chat-Antwort: {e}");
        }
        let _ = run.end(result);
        drop(done);
    });
    Ok(reply(202, &json!({ "ok": true })))
}

/// Stoppt die laufende Antwort (der bisherige Text wird gespeichert).
async fn stop(Path(id): Path<String>) -> Api {
    if let Some(job) = JOBS.lock().get(&id) {
        job.cancel.cancel();
    }
    ok(json!({ "ok": true }))
}

/// Meldet einen Zuschauer ab, sobald seine Verbindung endet.
struct Watching(Arc<Job>, String);
impl Drop for Watching {
    fn drop(&mut self) {
        self.0.state.lock().subscribers.retain(|s| s.id != self.1);
    }
}

fn sse(name: &str, data: &Value) -> Result<String, std::convert::Infallible> {
    Ok(format!("event: {name}\ndata: {data}\n\n"))
}

/// Laufende Antwort verfolgen: zuerst der bisherige Stand (`snapshot`), dann live.
async fn stream(Path(id): Path<String>, h: HeaderMap) -> Api {
    let job = JOBS.lock().get(&id).cloned();
    let app = is_bearer(&h);
    let events = async_stream::stream! {
        let Some(job) = job else {
            yield sse("snapshot", &json!({ "running": false, "phase": "idle", "text": "", "thinking": "" }));
            return;
        };
        let (send, mut receive) = unbounded_channel();
        let watching = Watching(job.clone(), uuid());
        // Stand und Anmeldung unter derselben Sperre, damit dazwischen nichts verloren geht.
        let snapshot = {
            let mut s = job.state.lock();
            s.subscribers.push(Subscriber { id: watching.1.clone(), send, app });
            json!({ "running": true, "phase": s.phase, "text": s.text, "thinking": s.thinking })
        };
        drop(job);
        yield sse("snapshot", &snapshot);
        while let Some(event) = receive.recv().await {
            yield sse(event["type"].as_str().unwrap_or("message"), &event);
        }
    };
    let res = Response::builder()
        .header("Content-Type", "text/event-stream")
        .header("Cache-Control", "no-cache")
        .header("X-Accel-Buffering", "no") // nginx davor darf den Stream nicht puffern
        .body(Body::from_stream(events))
        .expect("gültige Antwort");
    Ok(res)
}
