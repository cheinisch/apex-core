//! Morgen-Briefing, ausgelöst von einer Aufgabe mit `action: briefing` (siehe scheduler.rs).
//! Alle Läufe schreiben Text und Wetterkarte in denselben Chat; gemeldet wird über die Sende-Bausteine des Ablaufs, sonst an Web und App.

use crate::agents::supervisor::{briefing_style, flow_briefing_style, frame_briefing, run_supervisor, Jobs, BRIEFING_AGENTS, BRIEFING_GOAL};
use crate::briefing_flow::briefing_plan;
use crate::cards::weather_blocks;
use crate::comm::{deliver, Message};
use crate::db;
use crate::util::*;
use rusqlite::params;
use serde_json::Value;

/// Feste Id des gemeinsamen Briefing-Chats.
pub const BRIEFING_CHAT_ID: &str = "briefing";

/// Legt den Briefing-Chat an, falls er fehlt (auch nach dem Löschen), und rückt ihn in der Chatliste nach oben.
/// Ein vom Nutzer geänderter Titel bleibt erhalten.
fn open_chat(at: &str) -> Res<()> {
    db::run(
        "INSERT INTO conversations (id, title, created_at) VALUES (?, 'Morgen-Briefing', ?) ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at",
        params![BRIEFING_CHAT_ID, at],
    )?;
    Ok(())
}

/// Holt die früheren Einzel-Chats (erkennbar an ihrer Briefing-Meldung) samt Rückfragen in den gemeinsamen Chat.
pub fn merge_old_chats() -> Res<()> {
    db::transaction(|| {
        let old: Vec<(String, String)> = db::rows(
            "SELECT c.id, c.created_at FROM conversations c
             WHERE c.id <> ? AND c.id IN (SELECT conversation_id FROM notifications WHERE kind = 'briefing' AND conversation_id IS NOT NULL)
             ORDER BY c.created_at",
            [BRIEFING_CHAT_ID],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let Some((_, newest)) = old.last() else { return Ok(()) };
        open_chat(newest)?;
        for (id, _) in &old {
            for table in ["messages", "notifications", "scheduled_messages"] {
                db::run(&format!("UPDATE {table} SET conversation_id = ? WHERE conversation_id = ?"), params![BRIEFING_CHAT_ID, id])?;
            }
            db::run("DELETE FROM conversations WHERE id = ?", [id])?;
        }
        Ok(())
    })
}

/// Text für die Meldung und den Chat (dort zusätzlich mit Wetterkarten).
async fn create(flow: &Value) -> Res<(String, String)> {
    let result = match briefing_plan(flow) {
        Some(p) if p.jobs.is_empty() => return fail("Mit „Briefing schreiben“ ist kein Baustein „Agent fragen“ verbunden"),
        Some(p) => {
            let agents: Vec<String> = p.jobs.iter().map(|j| text(j, "agent")).collect();
            run_supervisor(BRIEFING_GOAL, Jobs::Fixed(p.jobs), Some(&flow_briefing_style(&agents, &p.wish))).await?
        }
        None => run_supervisor(BRIEFING_GOAL, Jobs::agents(&BRIEFING_AGENTS), Some(&briefing_style())).await?,
    };
    let answer = text(&result, "answer");
    if answer.is_empty() {
        return fail("Das Modell hat nichts geantwortet");
    }
    let framed = frame_briefing(&answer);
    let mut chat = vec![framed.clone()];
    chat.extend(weather_blocks(&result["cards"]["weather"]));
    Ok((framed, chat.join("\n\n")))
}

/// Erstellt das Briefing; `name` ist der Titel der Aufgabe und damit der Meldung.
pub async fn run_briefing(name: &str, flow: &Value) -> Res<()> {
    let channels = briefing_plan(flow).map(|p| p.channels).filter(|c| !c.is_empty()).unwrap_or_else(|| vec!["web".into(), "app".into()]);
    let (title, body, chat) = match create(flow).await {
        Ok((body, chat)) => (name.to_string(), body, chat),
        Err(e) => {
            let reason = format!("Das Briefing konnte nicht erstellt werden: {}", cut(&e.0, 300));
            (format!("{name} fehlgeschlagen"), reason.clone(), reason)
        }
    };
    let at = now_iso();
    open_chat(&at)?;
    db::run(
        "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)",
        params![uuid(), BRIEFING_CHAT_ID, chat, at],
    )?;
    let m = Message {
        kind: "briefing",
        channels: Some(channels),
        exact: true,
        conversation: Some(BRIEFING_CHAT_ID),
        ..Message::new(&title, cut(&body, 3500))
    };
    deliver(m).await?;
    Ok(())
}
