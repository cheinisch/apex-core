//! Supervisor. Läuft komplett im Tools-Dienst (`tools/app/supervisor.py`); der Core liefert nur Ollama-Adresse, Modell,
//! Zeitzone, Standort, Himmelsschalter und – pro Anfrage, nie gespeichert – die Zugangsdaten für Nextcloud und Postfach.

use super::ops::project_snapshot;
use super::specialists::{add_news, add_sky, base_body};
use super::tool_reply;
use crate::agent_status::begin_run;
use crate::auth::display_name;
use crate::http::{secs, tools_post_long};
use crate::mail::mail_config;
use crate::nextcloud::nextcloud_config;
use crate::profile_store;
use crate::prompts::{BRIEFING_ORDER, BRIEFING_STYLE_HEAD, BRIEFING_STYLE_TAIL};
use crate::salutations;
use crate::timezone::{app_timezone, app_tz};
use crate::util::*;
use serde_json::{json, Value};

/// Längste Wartezeit auf den Tools-Dienst. Schlimmster Fall im Planen: 4 Modellaufrufe zu je 150 s plus 3 Runden Arbeiter
/// zu je 150 s = 1050 s, dazu Reserve. Die Grenzen stehen in `tools/app/supervisor.py` (`MAX_PLAN_ROUNDS`, `WORKER_TIMEOUT`).
const TIMEOUT_S: u64 = 20 * 60;

/// Arbeiter des Morning Briefings: alles, was ohne weiteren Auftrag etwas liefern kann.
pub const BRIEFING_AGENTS: [&str; 8] = ["warnings", "calendar", "planner", "projects", "mail", "weather", "astro", "news"];
pub const BRIEFING_GOAL: &str = "Morning Briefing für heute";

/// Welche Arbeiter laufen.
pub enum Jobs {
    /// Das Modell plant selbst.
    Plan,
    /// Genau diese, gleichzeitig, mit ihrem Standardauftrag.
    Agents(Vec<String>),
    /// Genau diese Aufträge `{agent, task}`.
    Fixed(Vec<Value>),
}
impl Jobs {
    pub fn agents(ids: &[&str]) -> Jobs {
        Jobs::Agents(ids.iter().map(|s| s.to_string()).collect())
    }
}

/// Form des Standard-Briefings.
pub fn briefing_style() -> String {
    format!("{BRIEFING_STYLE_HEAD}{BRIEFING_ORDER}{BRIEFING_STYLE_TAIL}")
}

/// Setzt Begrüßung und Verabschiedung passend zur Tageszeit um den Text; fest im Code, damit sie nie fehlen.
pub fn frame_briefing(answer: &str) -> String {
    let name = display_name();
    let say = |kind| text(&salutations::render(kind, "time", app_tz(), &app_timezone(), name.as_deref()), "text");
    format!("{}\n\n{}\n\n{}", say("greeting"), answer.trim(), say("farewell"))
}

/// Für ein Briefing aus Bausteinen: Reihenfolge der Ergebnisse, dazu der Wunsch aus „Briefing schreiben“.
pub fn flow_briefing_style(agents: &[String], wish: &str) -> String {
    let mut topics: Vec<&str> = vec![];
    for a in agents {
        let t = match a.as_str() {
            "warnings" => "Warnungen",
            "calendar" => "Termine",
            "planner" => "Aufgaben",
            "projects" => "Projekte",
            "mail" => "Post",
            "weather" => "Wetter",
            "astro" => "Himmel",
            "stocks" => "Aktien",
            "news" => "Nachrichten",
            other => other,
        };
        if !topics.contains(&t) {
            topics.push(t);
        }
    }
    let wish = if wish.is_empty() { String::new() } else { format!(" Zusätzlicher Wunsch: {wish}") };
    format!("{BRIEFING_STYLE_HEAD}in dieser Reihenfolge: {}{BRIEFING_STYLE_TAIL}{wish}", topics.join(", "))
}

async fn work(goal: &str, jobs: Jobs, style: Option<&str>) -> Res<Value> {
    // Projekte sind eine Momentaufnahme aus dem Core; ist der Planer nicht erreichbar, steht der Arbeiter einfach nicht zur Verfügung.
    let projects = project_snapshot().await.unwrap_or_default();
    let mut b = base_body("supervisor", goal)?; // enthält auch `query`, das der Tools-Dienst ignoriert
    add_sky(&mut b);
    add_news(&mut b)?;
    b.insert("goal".into(), json!(goal));
    match jobs {
        Jobs::Plan => {}
        Jobs::Agents(a) => drop(b.insert("agents".into(), json!(a))),
        Jobs::Fixed(j) => drop(b.insert("jobs".into(), json!(j))),
    }
    set_opt(&mut b, "style", style);
    set_opt(&mut b, "profile", Some(profile_store::for_prompt()).filter(|p| !p.is_empty()));
    set_opt(&mut b, "nextcloud", nextcloud_config().map(|c| json!(c)));
    set_opt(&mut b, "mail", mail_config().map(|c| json!(c)));
    set_opt(&mut b, "projects", (!projects.is_empty()).then_some(projects));
    tools_post_long("/agents/supervisor", &Value::Object(b), secs(TIMEOUT_S)).await
}

/// Läuft ein Ziel durch den Supervisor und meldet den Lauf für die Agenten-Ansicht an: `{answer, model, steps, skipped, cards?}`.
pub async fn run_supervisor(goal: &str, jobs: Jobs, style: Option<&str>) -> Res<Value> {
    let run = begin_run("supervisor", goal);
    run.end(work(goal, jobs, style).await)
}

/// Das feste Morning Briefing.
pub async fn run_standard_briefing(goal: &str) -> Res<Value> {
    run_supervisor(goal, Jobs::agents(&BRIEFING_AGENTS), Some(&briefing_style())).await
}

/// Führt `ask_supervisor` aus: das Chat-Modell übergibt ein Ziel, das mehrere Quellen braucht.
pub async fn run_supervisor_tool(args: &Value) -> String {
    let goal = arg(args, "goal");
    if goal.is_empty() {
        return tool_reply(fail("kein Ziel angegeben"));
    }
    let briefing = args["briefing"] == json!(true);
    let result = if briefing { run_standard_briefing(&goal).await } else { run_supervisor(&goal, Jobs::Plan, None).await };
    tool_reply(result.map(|r| {
        let answer = r["answer"].as_str().unwrap_or("");
        let ran: Vec<Value> = r["steps"].as_array().into_iter().flatten().map(|s| json!({ "agent": s["agent"], "ok": s["ok"] })).collect();
        json!({ "answer": if briefing { frame_briefing(answer) } else { answer.into() }, "model": r["model"], "ran": ran })
    }))
}
