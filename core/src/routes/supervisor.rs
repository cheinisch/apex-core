//! Supervisor und Morning Briefing.

use crate::agents::supervisor::{frame_briefing, run_standard_briefing, run_supervisor, Jobs, BRIEFING_GOAL};
use crate::comm::{deliver, Message};
use crate::util::*;
use axum::routing::post;
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new().route("/agents/supervisor", post(supervisor)).route("/agents/briefing", post(briefing))
}

/// `{goal, agents?}` → `{answer, model, steps, skipped}`. Ohne `agents` plant das Modell selbst, welche
/// Arbeiter es startet; mit `agents` laufen genau diese gleichzeitig. 502, wenn Modell oder alle Quellen scheitern.
async fn supervisor(JsonBody(b): JsonBody) -> Api {
    let goal = text(&b, "goal");
    if len(&goal) < 2 {
        return Err(bad(400, "Ziel fehlt"));
    }
    let jobs = match b.get("agents") {
        None => Jobs::Plan,
        Some(Value::Array(a)) if a.len() <= 10 && a.iter().all(Value::is_string) => Jobs::Agents(strings(&b["agents"])),
        Some(_) => return Err(bad(400, "`agents` muss eine Liste mit höchstens 10 Namen sein")),
    };
    ok(run_supervisor(cut(&goal, 2000), jobs, None).await.or_status(502)?)
}

/// Feste Quellen, feste Gliederung. Der Supervisor liest nur. Mit `{deliver: true}` stellt der Core das
/// Ergebnis danach über die Kommunikation zu (Telegram, Web, App); `delivery` nennt das Ergebnis des Versands.
async fn briefing(JsonBody(b): JsonBody) -> Api {
    let mut result = run_standard_briefing(BRIEFING_GOAL).await.or_status(502)?;
    let Some(answer) = result["answer"].as_str().filter(|a| !a.is_empty()).map(frame_briefing) else { return ok(result) };
    result["answer"] = json!(answer);
    if b["deliver"] == json!(true) {
        let d = deliver(Message { kind: "briefing", ..Message::new("Morning Briefing", &answer) }).await.or_status(502)?;
        result["delivery"] = json!({ "channels": d.note.channels, "telegram": d.note.telegram, "fallback": d.fallback, "error": d.note.error });
    }
    ok(result)
}
