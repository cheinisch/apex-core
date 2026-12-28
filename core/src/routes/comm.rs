//! Kommunikation: Kanalstand, direkter Versand, Meldungsliste für Web und App und der Comm-Agent.

use super::Params;
use crate::agents::comm::run_comm_agent;
use crate::comm::*;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, post};
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new()
        .route("/comm/channels", get(|| async { ok(channel_status()?) }))
        .route("/comm/send", post(send))
        .route("/notifications", get(list))
        .route("/notifications/read-all", post(|| async { ok(json!({ "updated": mark_all_read()? })) }))
        .route("/notifications/{id}/read", post(read))
        .route("/agents/comm", post(agent))
}

/// Meldung direkt zustellen, ohne Modell: `{title, text, priority?, channels?}` → die gespeicherte Meldung samt
/// Telegram-Ergebnis (`telegram`: sent, failed, skipped) und `fallback`. 400 bei ungültiger Eingabe.
async fn send(JsonBody(b): JsonBody) -> Api {
    let (title, body) = (text(&b, "title"), text(&b, "text"));
    if title.is_empty() || len(&title) > TITLE_MAX {
        return Err(bad(400, format!("Titel fehlt oder ist länger als {TITLE_MAX} Zeichen")));
    }
    if body.is_empty() || len(&body) > TEXT_MAX {
        return Err(bad(400, format!("Text fehlt oder ist länger als {TEXT_MAX} Zeichen")));
    }
    let channels = clean_channels(&b["channels"]);
    if b.get("channels").is_some() && channels.is_none() {
        return Err(bad(400, format!("channels: Liste aus {}", CHANNELS.join(", "))));
    }
    let priority = clean_priority(&b["priority"]);
    created(deliver(Message { priority: &priority, channels, kind: "manual", ..Message::new(&title, &body) }).await.or_status(400)?)
}

/// Meldungen, neueste zuerst: `?channel=web|app`, `?unread=1`, `?limit=` (Standard 30, höchstens 100) → `{items, unread}`.
async fn list(q: Params) -> Api {
    let channel = q.get("channel").map(String::as_str);
    if channel.is_some_and(|c| !CHANNELS.contains(&c)) {
        return Err(bad(400, "channel ungültig"));
    }
    let unread = matches!(q.get("unread").map(String::as_str), Some("1" | "true"));
    let limit = q.get("limit").and_then(|l| number_of(l)).filter(|l| *l != 0.0).unwrap_or(30.0).round().max(1.0);
    let (items, open) = list_notifications(channel, unread, limit as usize)?;
    ok(json!({ "items": items, "unread": open }))
}

async fn read(Path(id): Path<String>) -> Api {
    mark_read(&id)?;
    no_content()
}

/// Comm-Agent: `{request}` → `{answer, model, delivered}`; `delivered` sind die zugestellten Meldungen. 502 bei Fehler.
async fn agent(JsonBody(b): JsonBody) -> Api {
    let request = text(&b, "request");
    if len(&request) < 2 {
        return Err(bad(400, "Auftrag fehlt"));
    }
    ok(run_comm_agent(cut(&request, 2000), None).await.or_status(502)?.0)
}
