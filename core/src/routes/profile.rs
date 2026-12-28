//! „Wissen über mich“: Datei lesen und schreiben, Assistent und geführter Modus.

use crate::profile_assistant::assist_profile;
use crate::profile_interview::{answer_interview, start_interview, InterviewInput, MAX_STEPS};
use crate::profile_store::{read, write, MAX_PROFILE};
use crate::util::*;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/profile", get(|| async { ok(read()?) }).put(save))
        .route("/profile/interview/start", post(|| async { ok(start_interview()) }))
        .route("/profile/interview/answer", post(answer))
        .route("/profile/assist", post(assist))
}

fn check_length(content: &str) -> Result<(), ApiError> {
    if len(content) > MAX_PROFILE {
        return Err(bad(400, format!("Höchstens {MAX_PROFILE} Zeichen")));
    }
    Ok(())
}

async fn save(JsonBody(b): JsonBody) -> Api {
    let Some(content) = b["content"].as_str() else { return Err(bad(400, "content (Text) ist erforderlich")) };
    check_length(content)?;
    ok(write(content)?)
}

/// Geführter Modus: Antwort zur aktuellen Frage einarbeiten (`answer` null = übersprungen); liefert die nächste Frage.
async fn answer(JsonBody(b): JsonBody) -> Api {
    let Some(step) = b["step"].as_u64().map(|s| s as usize).filter(|s| *s < MAX_STEPS) else { return Err(bad(400, "ungültiger Schritt")) };
    let (title, question) = (text(&b, "title"), text(&b, "question"));
    if title.is_empty() || len(&title) > 80 || question.is_empty() || len(&question) > 300 {
        return Err(bad(400, "Titel oder Frage fehlt oder ist zu lang"));
    }
    let own = |k: &str| b[k].as_str().unwrap_or("").to_string();
    let (draft, answer) = (own("draft"), own("answer"));
    check_length(&draft)?;
    if len(&answer) > 2000 {
        return Err(bad(400, "Antwort ist zu lang (max. 2000 Zeichen)"));
    }
    let asked = strings(&b["asked"]).iter().take(30).map(|q| cut(q, 300).to_string()).collect();
    ok(answer_interview(InterviewInput { step, title, question, answer, draft, asked }).await.or_status(502)?)
}

/// Assistent: schlägt zu einer Nachricht eine geänderte Fassung vor (speichert nicht).
async fn assist(JsonBody(b): JsonBody) -> Api {
    let message = text(&b, "message");
    if message.is_empty() {
        return Err(bad(400, "message ist erforderlich"));
    }
    if len(&message) > 2000 {
        return Err(bad(400, "Nachricht ist zu lang (max. 2000 Zeichen)"));
    }
    let turns: Vec<Value> = b["history"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let role = t["role"].as_str().filter(|r| ["user", "assistant"].contains(r))?;
            Some(json!({ "role": role, "content": cut(t["content"].as_str()?, 2000) }))
        })
        .collect();
    let recent = turns[turns.len().saturating_sub(10)..].to_vec();
    ok(assist_profile(&message, recent).await.or_status(502)?)
}
