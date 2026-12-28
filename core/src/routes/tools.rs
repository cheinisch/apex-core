//! Führt ein Chat-Werkzeug direkt aus, ohne Modell – zum Testen (`./apex tool <name> '<json>'`).

use crate::tools::run_tool;
use crate::util::*;
use axum::extract::Path;
use axum::routing::post;
use axum::Router;

pub fn router() -> Router {
    // Body: die Argumente des Werkzeugs, z. B. `{"place": "Geisenheim"}`.
    Router::new().route(
        "/tools/{name}",
        post(|Path(name): Path<String>, JsonBody(b): JsonBody| async move { Api::Ok(raw_json(200, run_tool(&name, &b).await)) }),
    )
}
