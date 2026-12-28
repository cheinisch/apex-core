//! Modellstatus und Modellliste für das Dashboard.

use super::chat::active_phase;
use crate::ollama::*;
use crate::ollama_watch::is_loading;
use crate::util::*;
use axum::routing::get;
use axum::Router;
use futures_util::future::join_all;
use serde_json::json;

pub fn router() -> Router {
    Router::new().route("/ollama/status", get(status)).route("/ollama/models", get(models))
}

/// Kurzstatus für den Modell-Punkt im Dashboard: erreichbar, geladene Modelle, laufende Phase.
async fn status() -> Api {
    let (base, model, available) = (url(), settings_model(), settings_available());
    if base.is_empty() {
        return ok(
            json!({ "configured": false, "reachable": null, "model": model, "available": available, "loaded": [], "loading": false, "phase": "idle" }),
        );
    }
    let loaded = running(&base).await;
    ok(json!({
        "configured": true, "reachable": loaded.is_some(), "model": model, "available": available,
        "loaded": loaded.unwrap_or_default(), "loading": is_loading(), "phase": active_phase(),
    }))
}

/// Modellliste mit Fähigkeiten, für die Einstellungen.
async fn models() -> Api {
    let base = url();
    if base.is_empty() {
        return Err(bad(400, "Keine Ollama-Adresse hinterlegt"));
    }
    let mut list = tags(&base).await.map_err(|e| bad(502, format!("Ollama nicht erreichbar: {e}")))?;
    let caps = join_all(list.iter().map(|m| capabilities(&base, m["name"].as_str().unwrap_or("")))).await;
    for (m, c) in list.iter_mut().zip(caps) {
        m["capabilities"] = json!(c);
    }
    ok(json!({ "version": version(&base).await, "models": list }))
}
