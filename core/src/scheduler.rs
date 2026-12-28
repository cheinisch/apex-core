//! Scheduler für den Aufgabenplaner: prüft im Hintergrund, welche Aufgaben fällig sind, und meldet sie einmal
//! (Browser und Smartphone immer, Telegram nach Einstellung). Die Aufgaben selbst liegen im Python-Dienst (`/planner`);
//! hier wird nur gelesen und die Meldung mit `POST /planner/tasks/:id/notified` festgehalten.
//!
//! Aufgaben mit `action: briefing` erstellen statt der Meldung das Morgen-Briefing. Wiederkehrende Aufgaben (`repeat`)
//! rücken danach auf den nächsten Termin. Ausgeführt wird der Ablauf (`flow`) nur beim Briefing (briefing_flow.rs).

use crate::briefing::run_briefing;
use crate::comm::{deliver, Message};
use crate::http::{tools_get, tools_post};
use crate::price_watch::run_due_prices;
use crate::settings_store;
use crate::task_runs::track_task;
use crate::telegram::telegram_config;
use crate::timezone::app_timezone;
use crate::util::*;
use serde_json::{json, Value};

/// So lange nach dem Termin wird ein verpasstes Briefing (Core war aus) noch nachgeholt.
const BRIEFING_CATCH_UP_MS: i64 = 2 * 60 * 60 * 1000;

/// Fällige, offene und noch nicht gemeldete Aufgaben mit ihrem Termin, älteste zuerst.
fn due_tasks(tasks: &Value, now: i64) -> Vec<(i64, &Value)> {
    let mut due: Vec<(i64, &Value)> = tasks
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| t["done"] != json!(true) && t["notifiedAt"].as_str().is_none_or(str::is_empty))
        .filter_map(|t| Some((parse_date(t["due"].as_str()?)?, t)))
        .filter(|(at, _)| *at <= now)
        .collect();
    due.sort_by_key(|(at, _)| *at);
    due
}

/// Nach der Meldung: wiederkehrende Aufgaben auf den nächsten Termin setzen, andere als gemeldet merken.
async fn finish(task: &Value) -> Res<()> {
    let id = enc(task["id"].as_str().unwrap_or(""));
    if task["repeat"].is_object() {
        tools_post(&format!("/planner/tasks/{id}/advance"), &json!({ "timezone": app_timezone() })).await?;
    } else {
        tools_post(&format!("/planner/tasks/{id}/notified"), &json!({})).await?;
    }
    Ok(())
}

/// Einmal durchlaufen: fällige Aufgaben melden und markieren. Gemeldet wird immer an Browser und Smartphone (Web-Liste
/// und App-Push, siehe `comm.rs`), zusätzlich über Telegram, wenn `taskNotify` das vorsieht und der Bot verbunden ist.
async fn run_due_tasks() -> Res<()> {
    let telegram = settings_store::read()["taskNotify"] != json!("web") && telegram_config().is_some();
    let tasks = tools_get("/planner/tasks").await?;
    let now = now_ms();
    for (at, task) in due_tasks(&tasks, now) {
        let title = task["title"].as_str().unwrap_or("").to_string();
        if task["action"] == json!("briefing") {
            // Zuerst weiterrücken: Das Briefing dauert Minuten, darf weder doppelt laufen noch andere Meldungen aufhalten
            finish(task).await?;
            if now - at <= BRIEFING_CATCH_UP_MS {
                let flow = task["flow"].clone();
                tokio::spawn(async move {
                    if let Err(e) = track_task(&title, run_briefing(&title, &flow)).await {
                        eprintln!("Briefing fehlgeschlagen: {e}");
                    }
                });
            }
            continue;
        }
        let text = if task["source"] == json!("agent") { format!("{title} (vom Agenten angelegt)") } else { title };
        let mut channels = vec!["web".to_string(), "app".into()];
        if telegram {
            channels.insert(0, "telegram".into());
        }
        if let Err(e) = deliver(Message { channels: Some(channels), kind: "task", ..Message::new("Aufgabe fällig", &text) }).await {
            eprintln!("Meldung für Aufgabe {} fehlgeschlagen: {e}", task["id"]);
            continue;
        }
        finish(task).await?;
    }
    Ok(())
}

/// Startet den Hintergrundlauf: 20 s nach dem Start, danach jede Minute.
pub fn start() {
    tokio::spawn(async {
        sleep_ms(20_000).await;
        let mut tick = tokio::time::interval(crate::http::secs(60));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            // Dienst nicht erreichbar oder Fehler: beim nächsten Durchlauf erneut versuchen
            if let Err(e) = run_due_tasks().await {
                eprintln!("Scheduler: {e}");
            }
            if let Err(e) = run_due_prices().await {
                eprintln!("Scheduler (Preise): {e}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nur_faellige_offene_ungemeldete() {
        let t = |id: &str, due: Value, done: bool, notified: Value| json!({ "id": id, "due": due, "done": done, "notifiedAt": notified });
        let tasks = json!([
            t("spaet", json!("2026-01-01T09:30:00Z"), false, Value::Null),
            t("frueh", json!("2026-01-01T10:00:00+01:00"), false, Value::Null),
            t("zukunft", json!("2027-01-01T00:00:00Z"), false, Value::Null),
            t("fertig", json!("2026-01-01T08:00:00Z"), true, Value::Null),
            t("gemeldet", json!("2026-01-01T08:00:00Z"), false, json!("x")),
            t("ohne", Value::Null, false, Value::Null),
        ]);
        let now = parse_date("2026-01-01T12:00:00Z").unwrap();
        assert_eq!(due_tasks(&tasks, now).iter().map(|(_, t)| t["id"].as_str().unwrap()).collect::<Vec<_>>(), ["frueh", "spaet"]);
    }
}
