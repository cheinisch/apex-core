//! Geplante Nachrichten und Aufträge aus dem Chat (siehe `scheduled_messages.rs`): ansehen und vorher löschen.

use crate::db;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{delete, get};
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new().route("/scheduled-messages", get(list)).route("/scheduled-messages/{id}", delete(remove))
}

async fn list() -> Api {
    let list = db::rows("SELECT id, conversation_id, body, due_at, kind FROM scheduled_messages ORDER BY due_at", [], |r| {
        let col = |i: usize| r.get::<_, String>(i);
        Ok(json!({ "id": col(0)?, "conversationId": col(1)?, "text": col(2)?, "due": col(3)?, "kind": col(4)? }))
    })?;
    ok(list)
}

async fn remove(Path(id): Path<String>) -> Api {
    if db::run("DELETE FROM scheduled_messages WHERE id = ?", [&id])? == 0 {
        return Err(bad(404, "Nachricht nicht gefunden (vielleicht schon gesendet)"));
    }
    no_content()
}
