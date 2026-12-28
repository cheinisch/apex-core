//! Postfach-Watch: prüft alle fünf Minuten die neuen Nachrichten, lässt sie vom Postfach-Agenten (tools/,
//! `POST /mail/triage`) einordnen und meldet die als „hoch“ eingestuften über die Kommunikation (Browser, Smartphone und
//! Telegram). Hinaus gehen nur Absender, Betreff und der kurze Grund; der Mailtext nicht. Der Stand (letzte gesehene UID)
//! liegt in settings (id `mailState`). Beim ersten Lauf wird nichts gemeldet, nur der Stand gesetzt.

use crate::comm::{deliver, Message, CHANNELS};
use crate::http::{secs, tools_call};
use crate::mail::mail_config;
use crate::util::*;
use crate::{db, ollama};
use serde_json::{json, Value};

/// Ein Prüflauf. Ohne Postfach oder Modell passiert nichts.
async fn check_once() -> Res<()> {
    let model = ollama::settings_model();
    let Some(cfg) = mail_config().filter(|_| !model.is_empty()) else { return Ok(()) };
    let last = db::setting("mailState")?.and_then(|d| serde_json::from_str::<Value>(&d).ok()).and_then(|v| v["lastUid"].as_i64());
    let body = json!({
        "cfg": cfg, "ollama_url": ollama::url(), "model": model, "folder": "INBOX",
        "limit": if last.is_none() { 1 } else { 10 }, "since_uid": last,
    });
    let r = tools_call("/mail/triage", &body, secs(600)).await?;
    for m in r["messages"].as_array().into_iter().flatten().filter(|m| last.is_some() && m["priority"] == json!("hoch")) {
        let subject = m["subject"].as_str().filter(|s| !s.is_empty()).unwrap_or("(ohne Betreff)");
        let text = format!("Von: {}\nBetreff: {subject}\n{}", m["from"].as_str().unwrap_or(""), m["reason"].as_str().unwrap_or(""));
        let channels = Some(CHANNELS.map(String::from).to_vec());
        if let Err(e) = deliver(Message { channels, kind: "mail", ..Message::new("Wichtige Mail", &text) }).await {
            eprintln!("Mail-Meldung fehlgeschlagen: {e}");
        }
    }
    let newest = r["maxUid"].as_i64().unwrap_or(0).max(last.unwrap_or(0));
    db::set_setting("mailState", &json!({ "lastUid": newest }).to_string())
}

pub fn start() {
    tokio::spawn(async {
        sleep_ms(60_000).await;
        loop {
            if let Err(e) = check_once().await {
                eprintln!("Postfach-Prüfung fehlgeschlagen: {e}");
            }
            sleep_ms(5 * 60_000).await;
        }
    });
}
