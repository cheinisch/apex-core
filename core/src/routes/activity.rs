//! „Was geschah“: die letzten Agentenläufe, neueste zuerst.

use super::Params;
use crate::agent_status::agent_name;
use crate::trace_store::list_traces;
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new().route("/activity", get(list))
}

/// `?limit=` (Standard 30, höchstens 200), `?agent=` (Agent-ID) → `ActivityEvent[]`.
async fn list(q: Params) -> Api {
    let limit = q.get("limit").and_then(|l| number_of(l)).unwrap_or(30.0);
    let agent = q.get("agent").map(String::as_str).filter(|a| !a.is_empty());
    let events: Vec<Value> = list_traces(limit, agent)?
        .into_iter()
        .map(|t| {
            let mut e = obj(json!({
                "id": t.id.to_string(), "agent": agent_name(&t.agent), "tool": t.agent, "detail": t.task,
                "durationMs": t.duration_ms, "ok": t.ok, "at": t.started_at,
            }));
            set_opt(&mut e, "model", t.model);
            set_opt(&mut e, "error", t.error);
            Value::Object(e)
        })
        .collect();
    ok(events)
}
