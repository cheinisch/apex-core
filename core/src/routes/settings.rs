//! Einstellungen des Dashboards (Ollama-Adresse, Modell, Standort, System-Prompt, ...) liegen in SQLite
//! statt im Browser. Der Core speichert/merged nur ein Objekt; die Form gehört dem Dashboard.

use crate::ollama_watch::ensure_loaded;
use crate::settings_store::{assistant_name, load, write};
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/settings", get(|| async { ok(load()?) }).patch(change))
        // Wirksamer Name des Assistenten (nie leer), für Clients wie die Android-App.
        .route("/assistant", get(|| async { ok(json!({ "name": assistant_name() })) }))
}

async fn change(JsonBody(b): JsonBody) -> Api {
    let Value::Object(patch) = b else { return Err(bad(400, "Body muss ein Objekt sein")) };
    let mut merged = obj(load()?);
    merged.extend(patch);
    let merged = Value::Object(merged);
    write(&merged)?;
    // Modell- oder Adressänderung: gleich prüfen/nachladen, nicht erst beim nächsten Intervall.
    tokio::spawn(ensure_loaded());
    ok(merged)
}
