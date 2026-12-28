//! Zeitversetzte Nachrichten aus dem Chat („schick mir in 5 Minuten ein Hallo“): zur Zeit genau diesen Text an Web und
//! App senden und in das Gespräch schreiben. Anders als eine Aufgabe, die nur „Aufgabe fällig“ meldet.
//! Geplante Aufträge („prüfe in einer Stunde das Wetter“) führt zur Zeit der Supervisor aus.

use crate::agents::supervisor::{run_supervisor, Jobs};
use crate::cards::{stock_block, weather_blocks};
use crate::comm::{deliver, Message};
use crate::prompts::TASK_STYLE;
use crate::task_runs::track_task;
use crate::timezone::{app_tz, local, short_de, zoned_to_utc};
use crate::util::*;
use crate::{db, re};
use chrono::NaiveDate;
use rusqlite::params;
use serde_json::{json, Value};

const MAX_MINUTES: f64 = 525_600.0;
const MAX_REPEATS: usize = 100;

/// Zeitangabe für später („in 5 Minuten“, „um 18 Uhr“).
fn is_later(text: &str) -> bool {
    re!(r"(?i)\bin\s+(\d+|einer|einem|zwei|drei|fünf|zehn)\s+(sekunden?|minuten?|stunden?|tagen?)\b|\bum\s+\d{1,2}([:.]\d{2}|\s*uhr)").is_match(text)
}
/// Sendeauftrag mit späterem Zeitpunkt: darf nicht sofort verschickt oder nur als Aufgabe angelegt werden.
pub fn is_delayed_send(text: &str) -> bool {
    re!(r"(?i)\b(schick|schicke|schicken|send|sende|senden)\b").is_match(text) && is_later(text)
}
/// „Prüfe in einer Stunde …“: dafür reicht kein fester Text, der Auftrag muss ausgeführt werden.
pub fn is_delayed_work(text: &str) -> bool {
    re!(r"(?i)\b(prüf|check|schau|sieh|frag|such|recherchier|ermittl|fass|lies|informier)").is_match(text) && is_later(text)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// Wortlaut senden.
    Text,
    /// Auftrag ausführen und das Ergebnis senden.
    Task,
}

fn insert(conversation: &str, body: &str, due: i64, kind: Kind) -> Res<()> {
    db::run(
        "INSERT INTO scheduled_messages (id, conversation_id, body, due_at, kind) VALUES (?, ?, ?, ?, ?)",
        params![uuid(), conversation, body, iso(due), if kind == Kind::Task { "task" } else { "text" }],
    )?;
    Ok(())
}

/// Zeitpunkte einer täglichen Wiederholung: jede Uhrzeit an jedem Tag von heute bis `until`, nur Zukunft.
fn daily(times: &[Value], until: &str) -> Res<Vec<i64>> {
    let format = || Fail(r#"times als "HH:MM" und until als "YYYY-MM-DD" angeben"#.into());
    let mut clocks = vec![];
    for t in times {
        let Some(m) = re!(r"^(\d{1,2}):(\d{2})$").captures(t.as_str().unwrap_or("").trim()) else { continue };
        let (h, min): (u32, u32) = (m[1].parse().unwrap_or(99), m[2].parse().unwrap_or(99));
        if h > 23 || min > 59 {
            return Err(format());
        }
        clocks.push((h, min));
    }
    let last = NaiveDate::parse_from_str(until, "%Y-%m-%d").map_err(|_| format())?;
    if clocks.is_empty() {
        return Err(format());
    }
    let tz = app_tz();
    let now = now_ms();
    let today = local(now, tz).date_naive();
    if !(0..=60).contains(&(last - today).num_days()) {
        return fail("until muss zwischen heute und 60 Tagen später liegen");
    }
    let mut due: Vec<i64> = today
        .iter_days()
        .take_while(|d| *d <= last)
        .flat_map(|d| clocks.iter().filter_map(move |(h, m)| zoned_to_utc(d, *h, *m, tz)))
        .filter(|at| *at > now)
        .collect();
    due.sort_unstable();
    if due.is_empty() {
        return fail(format!("Keine Zeitpunkte in der Zukunft; jetzt ist {}", now_iso()));
    }
    if due.len() > MAX_REPEATS {
        return fail(format!("Höchstens {MAX_REPEATS} Zeitpunkte je Auftrag"));
    }
    Ok(due)
}

fn single(args: &Value) -> Res<i64> {
    let now = now_ms();
    let at = text(args, "at");
    let due = match to_num(&args["inMinutes"]).filter(|m| *m > 0.0) {
        Some(m) => Some(now.saturating_add((m.min(MAX_MINUTES * 2.0) * 60_000.0) as i64)),
        None if re!(r"(Z|[+-]\d{2}:?\d{2})$").is_match(&at) => parse_date(&at),
        None => return fail("inMinutes oder at (mit Zeitzone) angeben"),
    };
    due.filter(|d| *d > now && *d <= now + (MAX_MINUTES * 60_000.0) as i64)
        .ok_or_else(|| Fail(format!("Zeitpunkt liegt nicht in der Zukunft (höchstens ein Jahr); jetzt ist {}", now_iso())))
}

fn schedule(args: &Value, conversation: &str, kind: Kind) -> Res<Value> {
    let raw = arg(args, if kind == Kind::Task { "instruction" } else { "text" });
    let body = cut(&raw, 4000);
    if body.is_empty() {
        return fail("kein Text angegeben");
    }
    let tz = app_tz();
    if let (Kind::Task, Some(times), Some(until)) = (kind, args["times"].as_array(), args["until"].as_str()) {
        let due = daily(times, until.trim())?;
        db::transaction(|| due.iter().try_for_each(|t| insert(conversation, body, *t, kind)))?;
        return Ok(json!({
            "status": "geplant", "anzahl": due.len(), "erster": short_de(due[0], tz), "letzter": short_de(due[due.len() - 1], tz), "text": body,
        }));
    }
    let due = single(args)?;
    insert(conversation, body, due, kind)?;
    Ok(json!({ "status": "geplant", "text": body, "zeitpunkt": short_de(due, tz) }))
}

/// Merkt eine Nachricht oder einen Auftrag vor; das Ergebnis (JSON-Text) geht zurück ans Modell.
pub fn schedule_message(args: &Value, conversation: &str, kind: Kind) -> String {
    schedule(args, conversation, kind).unwrap_or_else(|e| json!({ "error": e.0 })).to_string()
}

/// Schreibt das Ergebnis ins Gespräch und meldet es an Web und App.
async fn send(conversation: &str, title: &str, text: &str, cards: Vec<String>) -> Res<()> {
    // Wurde das Gespräch inzwischen gelöscht, geht die Nachricht trotzdem raus, nur ohne Chat.
    let exists = db::row("SELECT 1 FROM conversations WHERE id = ?", [conversation], |_| Ok(()))?.is_some();
    if exists {
        let mut parts = vec![format!("📨 {text}")];
        parts.extend(cards);
        db::run(
            "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)",
            params![uuid(), conversation, parts.join("\n\n"), now_iso()],
        )?;
    }
    let channels = Some(vec!["web".into(), "app".into()]);
    deliver(Message { kind: "agent", channels, conversation: exists.then_some(conversation), ..Message::new(title, cut(text, 3500)) }).await?;
    Ok(())
}

/// Führt einen Auftrag über den Supervisor aus (Python, liest nur); Text und Karten für den Chat.
async fn work(goal: &str) -> Res<(String, Vec<String>)> {
    let r = run_supervisor(goal, Jobs::Plan, Some(TASK_STYLE)).await?;
    // Ohne gelaufene Quelle wäre die Antwort nur geraten.
    let steps = r["steps"].as_array().cloned().unwrap_or_default();
    if !steps.iter().any(|s| s["ok"] == json!(true)) {
        return fail(steps.iter().find_map(|s| s["error"].as_str()).unwrap_or("Dafür wurde keine Datenquelle abgefragt"));
    }
    let answer = text(&r, "answer");
    if answer.is_empty() {
        return fail("Das Modell hat nichts geantwortet");
    }
    let mut cards = weather_blocks(&r["cards"]["weather"]);
    if let Some(stocks) = r["cards"]["stocks"].as_array().filter(|s| !s.is_empty()) {
        cards.push(stock_block(stocks));
    }
    Ok((answer, cards))
}

async fn execute(conversation: &str, goal: &str) -> Res<()> {
    match work(goal).await {
        Ok((answer, cards)) => send(conversation, "Geplanter Auftrag", &answer, cards).await,
        Err(e) => {
            let reason = format!("„{goal}“ konnte nicht ausgeführt werden: {}", cut(&e.0, 300));
            send(conversation, "Geplanter Auftrag fehlgeschlagen", &reason, vec![]).await
        }
    }
}

/// Sendet fällige Nachrichten und startet fällige Aufträge. Der Eintrag wird vorher gelöscht, damit nichts doppelt
/// passiert. Jeder läuft nebenher, damit ein langsames Modell andere Nachrichten nicht aufhält.
fn send_due() -> Res<()> {
    let rows: Vec<(String, String, String, String)> =
        db::rows("SELECT id, conversation_id, body, kind FROM scheduled_messages WHERE due_at <= ? ORDER BY due_at", [now_iso()], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
    for (id, conversation, body, kind) in rows {
        if db::run("DELETE FROM scheduled_messages WHERE id = ?", [&id])? == 0 {
            continue;
        }
        tokio::spawn(async move {
            let done = if kind == "task" {
                track_task(&body, execute(&conversation, &body)).await
            } else {
                send(&conversation, "Nachricht", &body, vec![]).await
            };
            if let Err(e) = done {
                eprintln!("Geplante Nachricht fehlgeschlagen: {e}");
            }
        });
    }
    Ok(())
}

pub fn start() {
    tokio::spawn(async {
        loop {
            sleep_ms(10_000).await;
            if let Err(e) = send_due() {
                eprintln!("Geplante Nachrichten: {e}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn erkennt_spaetere_auftraege() {
        assert!(is_delayed_send("Schick mir in 5 Minuten ein Hallo"));
        assert!(!is_delayed_send("Schick mir ein Hallo"));
        assert!(is_delayed_work("Prüfe in einer Stunde das Wetter"));
        assert!(is_delayed_work("schau um 18:30 nach Warnungen"));
        assert!(!is_delayed_work("erinnere mich in 5 Minuten"));
    }
}
