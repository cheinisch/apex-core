//! Werkzeuge, die das Chat-Modell per Function Calling aufrufen kann. Sie laufen im Core und sprechen den internen
//! Tools-Dienst (apex-tools) an. Die Beschreibungen für das Modell stehen in `assets/chat_tools.json`.

use crate::agent_status::begin_run;
use crate::agents::code::run_code_agent;
use crate::agents::specialists::aurora_min_kp;
use crate::agents::tool_reply;
use crate::http::{tools_get, tools_post};
use crate::planner_client::{add_planner_task, planner_map, planner_tasks};
use crate::project_store::*;
use crate::search::add_search_params;
use crate::timezone::{app_timezone, app_tz, day_iso};
use crate::util::*;
use crate::{auth, chromecast, mail, re, salutations, settings_store};
use chrono::{Days, NaiveDate};
use serde_json::{json, Map, Value};
use std::sync::LazyLock;

/// Alle Werkzeuge des Chats, auch die der Fachagenten und Planer.
pub static TOOLS: LazyLock<Vec<Value>> =
    LazyLock::new(|| serde_json::from_str(include_str!("assets/chat_tools.json")).expect("gültige Werkzeugliste"));

/// Beschreibung eines einzelnen Werkzeugs.
pub fn tool_named(name: &str) -> Value {
    TOOLS.iter().find(|t| t["function"]["name"] == json!(name)).cloned().unwrap_or(Value::Null)
}

async fn geocode(q: &str) -> Res<Value> {
    tools_get(&format!("/geocode?q={}", enc(q))).await
}

/// Startet den Programmier-Agenten. Der Code geht als Markdown zurück an den Chat (zweiter Wert); das Modell
/// bekommt nur eine Bestätigung, damit es den Code nicht noch einmal ausschreibt.
pub async fn write_code(args: &Value) -> (String, Option<String>) {
    let task = arg(args, "task");
    if task.is_empty() {
        return (tool_reply(fail("keine Aufgabe angegeben")), None);
    }
    let language = text(args, "language");
    match run_code_agent(&task, Some(language.as_str()).filter(|l| !l.is_empty())).await {
        Ok(r) => {
            let note = json!({ "status": "ok", "hinweis": "Der Code steht bereits im Chat. Wiederhole ihn nicht, fasse nur kurz zusammen." });
            (note.to_string(), r["answer"].as_str().filter(|a| !a.is_empty()).map(String::from))
        }
        Err(e) => (tool_reply(Err(e)), None),
    }
}

async fn forecast(args: &Value) -> Res<(Value, Value)> {
    let place = arg(args, "place");
    if place.is_empty() {
        return fail("kein Ort angegeben");
    }
    let days = to_num(&args["days"]).filter(|d| *d != 0.0).unwrap_or(2.0).round().clamp(1.0, 7.0);
    let geo = geocode(&place).await?;
    let f = tools_get(&format!("/weather/forecast?lat={}&lon={}&days={days}&tz={}", geo["lat"], geo["lon"], enc(&app_timezone()))).await?;
    let hours: Vec<Value> = f["hours"]
        .as_array()
        .into_iter()
        .flatten()
        .take(12)
        .map(|h| json!({ "time": h["time"], "tempC": h["tempC"], "summary": h["summary"], "precipMm": h["precipMm"] }))
        .collect();
    let card = json!({ "place": geo["displayName"], "current": f["current"], "hours": hours, "days": f["days"] });
    let short = json!({
        "ort": geo["displayName"], "aktuell": f["current"], "tage": f["days"],
        "hinweis": "Die Wetterkarte steht bereits im Chat. Fasse nur kurz zusammen und nenne keine Werte, die nicht oben stehen.",
    });
    Ok((short, card))
}

/// Wetter für einen Ort: die kurze Fassung für das Modell und die Daten für die Wetterkarte im Chat.
/// Fehler kommen als JSON mit `error`, damit das Modell sie erklären kann.
pub async fn weather_tool(args: &Value) -> (String, Option<Value>) {
    match forecast(args).await {
        Ok((short, card)) => (short.to_string(), Some(card)),
        Err(e) => (tool_reply(Err(e)), None),
    }
}

/// Websuche über den Tools-Dienst: `{answer, sources, …}`.
pub async fn research(query: &str) -> Res<Value> {
    if query.is_empty() {
        return fail("keine Suchanfrage angegeben");
    }
    let mut body = obj(json!({ "query": query }));
    add_search_params(&mut body);
    let run = begin_run("research", query);
    run.end(tools_post("/research", &Value::Object(body)).await)
}

async fn check_mail(args: &Value) -> Res<Value> {
    if mail::mail_config().is_none() {
        return fail(mail::NOT_CONNECTED);
    }
    let day = |key: &str| args[key].as_str().filter(|d| re!(r"^\d{4}-\d{2}-\d{2}$").is_match(d)).map(String::from);
    let shift = |iso: &str, forward: bool| -> Res<String> {
        let d = NaiveDate::parse_from_str(iso, "%Y-%m-%d").map_err(|_| Fail(format!("ungültiges Datum {iso}")))?;
        let moved = if forward { d.checked_add_days(Days::new(1)) } else { d.checked_sub_days(Days::new(1)) };
        Ok(moved.unwrap_or(d).to_string())
    };
    let today = day_iso(app_tz(), 0);
    let since = match day("since") {
        Some(d) => d,
        None => shift(&today, false)?,
    };
    let until = day("until").unwrap_or(today);
    let mails = mail::period("INBOX", &since, &shift(&until, true)?, 30).await?;
    let list: Vec<Value> = mails
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| json!({ "von": m["from"], "betreff": m["subject"], "datum": m["date"], "ungelesen": m["unseen"] }))
        .collect();
    Ok(json!({ "status": "ok", "zeitraum": { "von": since, "bis": until }, "anzahl": list.len(), "nachrichten": list }))
}

async fn create_planner_task(args: &Value) -> Res<Value> {
    let mut title = arg(args, "title");
    if title.is_empty() {
        return fail("kein Titel angegeben");
    }
    let mut details = arg(args, "details");
    // Überlange Titel kürzen; der volle Wortlaut bleibt in den Details.
    if len(&title) > 80 {
        details = if details.is_empty() { title.clone() } else { format!("{title}\n\n{details}") };
        title = format!("{}…", cut(&title, 79).trim_end());
    }
    let mut due = Some(text(args, "due")).filter(|d| !d.is_empty());
    // Relative Angaben rechnet der Core, nicht das Modell.
    if let Some(m) = to_num(&args["inMinutes"]).filter(|m| *m > 0.0 && *m <= 525_600.0) {
        due = Some(iso(now_ms() + (m * 60_000.0) as i64));
    } else if due.as_deref().and_then(parse_date).is_some_and(|d| d < now_ms() - 60_000) {
        // Sonst meldet der Planer die Aufgabe sofort als fällig.
        return fail(format!("due liegt in der Vergangenheit; jetzt ist {}. Korrigiere due oder nutze inMinutes.", now_iso()));
    }
    // Die Herkunft legt der Core fest: vom Modell angelegte Aufgaben sind immer `agent`.
    let t = tools_post("/planner/tasks", &json!({ "title": title, "details": details, "due": due, "source": "agent" })).await?;
    Ok(json!({ "status": "ok", "id": t["id"], "title": t["title"], "due": t["due"] }))
}

async fn add_task_to_project(args: &Value) -> Res<Value> {
    let (wanted, title) = (arg(args, "project"), arg(args, "task"));
    if wanted.is_empty() || title.is_empty() {
        return fail("Projekt und Aufgabe angeben");
    }
    let all = list_projects()?;
    let by_name = || all.iter().find(|p| p.name.to_lowercase() == wanted.to_lowercase());
    let Some(project) = all.iter().find(|p| p.id == wanted).or_else(by_name) else {
        let names: Vec<&String> = all.iter().map(|p| &p.name).collect();
        return Ok(json!({ "error": format!("Projekt \"{wanted}\" nicht gefunden"), "vorhandene": names }));
    };
    // Vorhandene offene Aufgabe mit gleichem Titel wiederverwenden, sonst im Planer anlegen.
    let same = |t: &Value| t["done"] != json!(true) && t["title"].as_str().is_some_and(|x| x.to_lowercase() == title.to_lowercase());
    let open = planner_tasks().await?.into_iter().find(same);
    let new = open.is_none();
    let task = match open {
        Some(t) => t,
        None => add_planner_task(&title, None).await?,
    };
    link_task(&project.id, task["id"].as_str().unwrap_or(""))?;
    Ok(json!({ "status": "ok", "projekt": project.name, "aufgabe": task["title"], "neu": new }))
}

async fn work(name: &str, args: &Value) -> Res<Value> {
    match name {
        "get_salutation" => {
            let kind = if args["kind"] == json!("farewell") { "farewell" } else { "greeting" };
            let style = if args["style"] == json!("normal") { "normal" } else { "time" };
            Ok(salutations::render(kind, style, app_tz(), &app_timezone(), auth::display_name().as_deref()))
        }
        "geocode_address" => match arg(args, "query").as_str() {
            "" => fail("keine Adresse angegeben"),
            q => geocode(q).await,
        },
        "check_warnings" => {
            let place = arg(args, "place");
            if place.is_empty() {
                return fail("kein Ort angegeben");
            }
            let geo = geocode(&place).await?;
            let mut out: Map<String, Value> = obj(json!({ "place": geo["displayName"] }));
            out.extend(obj(tools_get(&format!("/warnings?lat={}&lon={}", geo["lat"], geo["lon"])).await?));
            Ok(Value::Object(out))
        }
        "check_aurora" => {
            if !settings_store::enabled("auroraEnabled") {
                return fail("Nordlicht-Quelle ist in den Einstellungen abgeschaltet");
            }
            tools_get(&format!("/aurora?min_kp={}", aurora_min_kp())).await
        }
        "research" => research(&arg(args, "query")).await,
        "find_chromecast" => {
            let r = chromecast::discover(args["timeout"].as_f64().map_or(5.0, |t| t.clamp(1.0, 15.0))).await?;
            let list: Vec<Value> = r["devices"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|d| json!({ "name": d["name"], "modell": d["model"], "ip": d["host"], "port": d["port"] }))
                .collect();
            Ok(json!({ "status": "ok", "anzahl": list.len(), "geraete": list }))
        }
        "check_mail" => check_mail(args).await,
        "create_planner_task" => create_planner_task(args).await,
        "list_projects" => {
            let tasks = planner_map().await?;
            let list: Vec<Value> = list_projects()?
                .iter()
                .map(|p| {
                    let (done, total) = progress_of(p, &tasks);
                    json!({ "id": p.id, "name": p.name, "status": p.status, "fortschritt": format!("{done} von {total} erledigt") })
                })
                .collect();
            Ok(json!({ "projekte": list }))
        }
        "create_project" => {
            let Some(name) = clean_name(&args["name"], NAME_MAX) else { return fail("kein Name angegeben") };
            let p = create_project(&name, &clean_description(&args["description"]).unwrap_or_default(), "aktiv")?;
            Ok(json!({ "status": "ok", "id": p.id, "name": p.name }))
        }
        "add_task_to_project" => add_task_to_project(args).await,
        _ => fail(format!("unbekanntes Werkzeug \"{name}\"")),
    }
}

/// Führt einen vom Modell angeforderten Werkzeugaufruf aus; das Ergebnis (JSON-Text) geht zurück ans Modell.
pub async fn run_tool(name: &str, args: &Value) -> String {
    match name {
        "get_weather" => weather_tool(args).await.0,
        "write_code" => write_code(args).await.0,
        _ => tool_reply(work(name, args).await),
    }
}
