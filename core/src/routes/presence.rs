//! Anwesenheit des Dashboards (siehe `presence.rs`).

use crate::presence::{drop_client, report};
use crate::util::*;
use axum::routing::post;
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new().route("/presence", post(heartbeat))
}

/// `{clientId, conversationId?, gone?}` → `204`. `conversationId` = Gespräch, das im Browser geöffnet ist
/// (leer, wenn keins); `gone: true` meldet den Browser ab. 400 bei fehlender oder ungültiger Kennung.
async fn heartbeat(JsonBody(b): JsonBody) -> Api {
    let Some(client) = b["clientId"].as_str().filter(|c| (8..=80).contains(&len(c))) else { return Err(bad(400, "clientId ungültig")) };
    if b["gone"] == json!(true) {
        drop_client(client);
    } else {
        report(client, b["conversationId"].as_str().filter(|c| !c.is_empty() && len(c) <= 80));
    }
    no_content()
}
