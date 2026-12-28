//! OPS-Agent (Projektmanager).

use crate::agents::ops::run_ops_agent;
use crate::util::*;
use axum::routing::post;
use axum::Router;

pub fn router() -> Router {
    Router::new().route("/agents/ops", post(ask))
}

/// `{question}` → `{answer, model, actions}`. `actions` sind die Änderungen, die der Agent vorgeschlagen und der Core
/// ausgeführt hat (`ok` und `detail` je Eintrag). 502, wenn Modell oder Planer scheitern.
async fn ask(JsonBody(b): JsonBody) -> Api {
    let question = text(&b, "question");
    if len(&question) < 2 {
        return Err(bad(400, "Frage fehlt"));
    }
    ok(run_ops_agent(cut(&question, 2000)).await.or_status(502)?)
}
