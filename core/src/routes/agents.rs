//! Status der Agenten und direkte Aufträge an Programmierer, Recherche und Fachagenten.

use crate::agent_status::list_agents;
use crate::agents::code::run_code_agent;
use crate::agents::research::run_research_agent;
use crate::agents::specialists::{run_specialist_agent, SPECIALIST_IDS};
use crate::util::*;
use axum::routing::{get, post};
use axum::Router;
use serde_json::Value;

pub fn router() -> Router {
    let base = Router::new()
        // Status aller Agenten: laufend, bereit oder letzter Lauf fehlgeschlagen.
        .route("/agents", get(|| async { ok(list_agents()) }))
        .route("/agents/code", post(code))
        .route("/agents/research", post(research));
    // Fachagenten: `{query}` → `{answer, model}`; 502, wenn Daten oder Modell scheitern.
    SPECIALIST_IDS.into_iter().fold(base, |r, id| {
        r.route(
            &format!("/agents/{id}"),
            post(move |JsonBody(b): JsonBody| async move { ok(run_specialist_agent(id, &query(&b)?, None).await.or_status(502)?) }),
        )
    })
}

fn query(b: &Value) -> Result<String, ApiError> {
    Some(text(b, "query")).filter(|q| len(q) >= 2).ok_or_else(|| bad(400, "Frage fehlt"))
}

/// Programmier-Agent: `{task, language?}` → `{answer, model}` (Markdown mit Codeblock); 502 bei Fehler.
async fn code(JsonBody(b): JsonBody) -> Api {
    let (task, language) = (text(&b, "task"), text(&b, "language"));
    if len(&task) < 3 {
        return Err(bad(400, "Aufgabe fehlt"));
    }
    ok(run_code_agent(&task, Some(cut(&language, 40)).filter(|l| !l.is_empty())).await.or_status(502)?)
}

/// Recherche-Agent: `{query}` → `{answer, sources, model}`; 502, wenn Suche oder Modell scheitert.
async fn research(JsonBody(b): JsonBody) -> Api {
    ok(run_research_agent(&query(&b)?).await.or_status(502)?)
}
