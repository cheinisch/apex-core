//! Kommunikation: wie Apex den Nutzer erreicht. Drei Kanäle:
//!  - `telegram`: Nachricht des Bots (Zugangsdaten in `telegram.rs`).
//!  - `web`: Meldungsliste in der Web-Oberfläche.
//!  - `app`: dieselbe Meldungsliste, von der Android-App abgerufen (`GET /notifications?channel=app`).
//!    Ist Push eingerichtet (`push.rs`, Firebase Cloud Messaging), geht die Meldung zusätzlich als Push aufs Gerät,
//!    außer bei niedriger Priorität. Push ist best effort: Fehler stehen nur im Log, die Liste bleibt die Wahrheit.
//!
//! Jede Zustellung wird in der Tabelle `notifications` festgehalten (das ist auch das Protokoll für den Comm-Agenten).
//! Fällt Telegram aus oder ist nicht verbunden, geht eine Meldung, die sonst nirgends ankäme, in die Web-Liste (Rückfall).

use crate::auth::list_sessions;
use crate::db;
use crate::push::{send_push, PushMessage, PushResult};
use crate::settings_store::assistant_name;
use crate::telegram::{send_telegram, telegram_config};
use crate::util::*;
use rusqlite::{params, Row};
use serde::Serialize;
use serde_json::{json, Value};

pub const CHANNELS: [&str; 3] = ["telegram", "web", "app"];
const PRIORITIES: [&str; 3] = ["low", "normal", "high"];

/// Meldungen, die Apex von sich aus schickt (Agenten, fällige Aufgaben, Preise, Briefing, wichtige Mails), gehen immer
/// auch an Browser (Web-Liste) und Smartphone (App), egal welche Kanäle gewählt sind. Telegram bleibt Sache der Auswahl.
const ALWAYS_PHONE_AND_BROWSER: [&str; 5] = ["agent", "task", "price", "briefing", "mail"];

pub const TITLE_MAX: usize = 80;
pub const TEXT_MAX: usize = 4000;
const KEEP: i64 = 200; // so viele Meldungen bleiben gespeichert

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    pub id: String,
    pub created_at: String,
    pub kind: String,
    pub priority: String,
    pub title: String,
    pub text: String,
    pub channels: Vec<String>,
    /// Ergebnis des Telegram-Versands (`sent`, `failed`, `skipped`); leer, wenn Telegram nicht gewählt war.
    pub telegram: Option<String>,
    pub error: Option<String>,
    pub read: bool,
    /// Gespräch, aus dem bzw. zu dem die Meldung stammt; ein Klick öffnet es.
    pub conversation_id: Option<String>,
}

fn from_row(r: &Row) -> rusqlite::Result<Notification> {
    let channels: String = r.get("channels")?;
    let priority: String = r.get("priority")?;
    let telegram: Option<String> = r.get("telegram")?;
    Ok(Notification {
        id: r.get("id")?,
        created_at: r.get("created_at")?,
        kind: r.get("kind")?,
        priority: clean_priority(&json!(priority)),
        title: r.get("title")?,
        text: r.get("body")?,
        channels: clean_channels(&serde_json::from_str(&channels).unwrap_or(Value::Null)).unwrap_or_default(),
        telegram: telegram.filter(|t| ["sent", "failed", "skipped"].contains(&t.as_str())),
        error: r.get("error")?,
        read: r.get::<_, Option<String>>("read_at")?.is_some(),
        conversation_id: r.get("conversation_id")?,
    })
}

/// Stand der Kanäle. Telegram gilt als verbunden, wenn Token und Chat gespeichert sind (nicht live geprüft).
pub fn channel_status() -> Res<Value> {
    let tg = telegram_config();
    let sessions = list_sessions(None)?;
    let last_seen = sessions.iter().filter(|s| s.client == "app").map(|s| &s.last_used).max();
    Ok(json!({
        "telegram": { "connected": tg.is_some(), "bot": tg.and_then(|t| t.bot_name) },
        "web": { "sessions": sessions.iter().filter(|s| s.client == "web").count() },
        "app": { "connected": last_seen.is_some(), "lastSeen": last_seen },
    }))
}

pub struct Message<'a> {
    pub title: &'a str,
    pub text: &'a str,
    pub priority: &'a str,
    /// Leer = alle Kanäle.
    pub channels: Option<Vec<String>>,
    pub kind: &'a str,
    pub conversation: Option<&'a str>,
    /// Genau diese Kanäle (vom Nutzer im Ablauf gewählt), ohne die automatische Ergänzung um Web und App.
    pub exact: bool,
}
impl<'a> Message<'a> {
    pub fn new(title: &'a str, text: &'a str) -> Self {
        Message { title, text, priority: "normal", channels: None, kind: "message", conversation: None, exact: false }
    }
}

#[derive(Clone, Serialize)]
pub struct Delivery {
    #[serde(flatten)]
    pub note: Notification,
    /// Wahr, wenn die Meldung in die Web-Liste umgeleitet wurde, weil Telegram sie nicht zustellen konnte.
    pub fallback: bool,
    /// Ergebnis des Push ans Smartphone; leer, wenn keiner versucht wurde.
    pub push: Option<PushResult>,
}

pub fn clean_priority(v: &Value) -> String {
    v.as_str().filter(|p| PRIORITIES.contains(p)).unwrap_or("normal").into()
}

/// Gültige Kanäle ohne Doppelte; `None`, wenn keiner übrig bleibt.
pub fn clean_channels(v: &Value) -> Option<Vec<String>> {
    let mut out: Vec<String> = vec![];
    for c in strings(v) {
        if CHANNELS.contains(&c.as_str()) && !out.contains(&c) {
            out.push(c);
        }
    }
    (!out.is_empty()).then_some(out)
}

/// Stellt eine Meldung zu und hält sie fest. Telegram-Fehler stehen im Ergebnis, sie sind kein Fehlschlag.
pub async fn deliver(m: Message<'_>) -> Res<Delivery> {
    let title = cut(m.title.trim(), TITLE_MAX).to_string();
    let text = cut(m.text.trim(), TEXT_MAX).to_string();
    if title.is_empty() || text.is_empty() {
        return fail("Titel und Text sind nötig");
    }
    let mut channels = m.channels.filter(|c| !c.is_empty()).unwrap_or_else(|| CHANNELS.map(String::from).to_vec());
    let add = |list: &mut Vec<String>, c: &str| {
        if !list.iter().any(|x| x == c) {
            list.push(c.into());
        }
    };
    // Niedrige Priorität stört nicht: nur die Liste, kein Telegram.
    if m.priority == "low" {
        channels.retain(|c| c != "telegram");
    }
    if channels.is_empty() {
        channels.push("web".into());
    }
    if !m.exact && ALWAYS_PHONE_AND_BROWSER.contains(&m.kind) {
        add(&mut channels, "web");
        add(&mut channels, "app");
    }
    let has = |list: &[String], c: &str| list.iter().any(|x| x == c);

    let (mut telegram, mut error) = (None, None);
    if has(&channels, "telegram") {
        if telegram_config().is_none() {
            telegram = Some("skipped");
            error = Some("Telegram ist nicht verbunden".to_string());
        } else {
            let mark = if m.priority == "high" { "‼️ " } else { "" };
            match send_telegram(&format!("{mark}{title}\n\n{text}"), json!({})).await {
                Ok(()) => telegram = Some("sent"),
                Err(e) => {
                    telegram = Some("failed");
                    error = Some(cut(&e.0, 300).to_string());
                }
            }
        }
    }

    // Rückfall: kam die Meldung über Telegram nicht an und wäre sonst nirgends sichtbar, kommt sie in die Web-Liste.
    let fallback = telegram.is_some_and(|t| t != "sent") && !has(&channels, "web") && !has(&channels, "app");
    if fallback {
        add(&mut channels, "web");
    }

    let note = Notification {
        id: uuid(),
        created_at: now_iso(),
        kind: cut(m.kind, 40).into(),
        priority: m.priority.into(),
        title,
        text,
        channels,
        telegram: telegram.map(String::from),
        error,
        read: false,
        conversation_id: m.conversation.map(String::from),
    };
    db::transaction(|| {
        db::run(
            "INSERT INTO notifications (id, created_at, kind, priority, title, body, channels, telegram, error, conversation_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                note.id,
                note.created_at,
                note.kind,
                note.priority,
                note.title,
                note.text,
                json!(note.channels).to_string(),
                note.telegram,
                note.error,
                note.conversation_id
            ],
        )?;
        db::run("DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT ?)", [KEEP])
    })?;

    let mut push = None;
    if has(&note.channels, "app") && note.priority != "low" {
        // Am Handy soll erkennbar sein, wer sich meldet.
        let name = assistant_name();
        let title = if note.title.starts_with(&name) { note.title.clone() } else { format!("{name}: {}", note.title) };
        let mut data = json!({ "id": note.id, "kind": note.kind, "priority": note.priority });
        if let Some(c) = &note.conversation_id {
            data["conversationId"] = json!(c);
        }
        let r = send_push(PushMessage { title, body: cut(&note.text, 500).into(), data }).await;
        if let Some(problem) = r.skipped.as_ref().or(r.error.as_ref()) {
            eprintln!("Push: {} zugestellt, {} fehlgeschlagen ({problem})", r.sent, r.failed);
        }
        push = Some(r);
    }
    Ok(Delivery { note, fallback, push })
}

/// Meldungen, neueste zuerst, und die Zahl der ungelesenen. `channel` zeigt nur Meldungen für diesen Kanal.
pub fn list_notifications(channel: Option<&str>, unread: bool, limit: usize) -> Res<(Vec<Notification>, usize)> {
    let mut list = db::rows("SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?", [KEEP], from_row)?;
    if let Some(ch) = channel {
        list.retain(|n| n.channels.iter().any(|c| c == ch));
    }
    let open = list.iter().filter(|n| !n.read).count();
    if unread {
        list.retain(|n| !n.read);
    }
    list.truncate(limit.clamp(1, 100));
    Ok((list, open))
}

pub fn mark_read(id: &str) -> Res<()> {
    db::run("UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL", params![now_iso(), id])?;
    Ok(())
}
pub fn mark_all_read() -> Res<usize> {
    db::run("UPDATE notifications SET read_at = ? WHERE read_at IS NULL", [now_iso()])
}
