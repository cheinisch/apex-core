//! `GET`/`PUT`/`DELETE` für den API-Schlüssel eines Dienstes; der Schlüssel wird nie ausgeliefert.

use crate::db;
use crate::openai_tts::{open_ai_key, save_key};
use crate::secret_box::key_missing;
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

/// `row` ist die Zeile in `settings`, `url` liefert die aktuell eingestellte Adresse.
pub fn key_routes(path: &str, row: &'static str, url: fn() -> String) -> Router {
    let state = move || -> Value { json!({ "hasKey": open_ai_key(row, &url()).is_some(), "keyMissing": key_missing() }) };
    let save = move |JsonBody(b): JsonBody| async move {
        let (url, key) = (url(), text(&b, "key"));
        if url.is_empty() {
            return Err(bad(400, "Zuerst eine Adresse speichern"));
        }
        if key.is_empty() || key.contains(char::is_whitespace) {
            return Err(bad(400, "Schlüssel fehlt oder enthält Leerzeichen"));
        }
        if key_missing() {
            return Err(bad(503, "APEX_SECRET_KEY ist nicht gesetzt"));
        }
        save_key(row, &url, &key)?;
        ok(state())
    };
    let remove = move || async move {
        db::clear_setting(row)?;
        no_content()
    };
    Router::new().route(path, get(move || async move { ok(state()) }).put(save).delete(remove))
}
