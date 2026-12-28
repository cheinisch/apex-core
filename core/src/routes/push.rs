//! Push für die Android-App (Firebase Cloud Messaging): Schlüssel verwalten, Geräte anmelden, Test.

use crate::auth::{list_sessions, token_from};
use crate::push::*;
use crate::secret_box::key_missing;
use crate::settings_store::assistant_name;
use crate::util::*;
use axum::extract::Path;
use axum::http::HeaderMap;
use axum::routing::{delete, get, post};
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new()
        // Stand ohne Schlüssel: `{configured, keyMissing, projectId, clientEmail, devices}`.
        .route("/push", get(|| async { ok(status()?) }).post(connect).delete(disconnect))
        .route("/push/test", post(test))
        .route("/push/devices", post(register))
        .route("/push/devices/{token}", delete(unregister))
}

/// `{serviceAccount}` (Inhalt der Schlüsseldatei als Text oder Objekt) → Stand. Google muss den Schlüssel
/// annehmen, erst dann wird er gespeichert. 400 bei ungültiger Eingabe, 503 ohne `APEX_SECRET_KEY`, 502 sonst.
async fn connect(JsonBody(b): JsonBody) -> Api {
    if key_missing() {
        return Err(bad(503, "APEX_SECRET_KEY ist nicht gesetzt (siehe .env). Ohne ihn speichert Apex keine Schlüssel."));
    }
    save(&parse_service_account(&b["serviceAccount"]).or_status(400)?).await.or_status(502)?;
    ok(status()?)
}

/// Testnachricht an alle angemeldeten Geräte (wird nicht in der Meldungsliste gespeichert) → `{sent, failed, skipped, error}`.
async fn test() -> Api {
    let s = status()?;
    if s["configured"] != json!(true) {
        return Err(bad(400, "Push ist nicht eingerichtet"));
    }
    if s["devices"] == json!(0) {
        return Err(bad(400, "Noch kein Gerät angemeldet. In der App anmelden und Benachrichtigungen erlauben."));
    }
    let r = send_push(PushMessage { title: assistant_name(), body: "Push funktioniert ✓".into(), data: json!({ "kind": "test" }) }).await;
    if r.sent == 0 {
        return Err(bad(502, r.error.unwrap_or_else(|| "Nicht zugestellt".into())));
    }
    ok(r)
}

/// Schlüssel entfernen (die Geräte bleiben angemeldet).
async fn disconnect() -> Api {
    clear()?;
    no_content()
}

/// Die App meldet ihr Firebase-Token an: `{token}` → 204. Das Gerät hängt an der aktuellen Sitzung.
async fn register(h: HeaderMap, JsonBody(b): JsonBody) -> Api {
    // Firebase-Gerätetokens sind lange Zeichenketten ohne Leerzeichen.
    let valid = |t: &&str| (20..=4096).contains(&len(t)) && !t.contains(char::is_whitespace);
    let Some(token) = b["token"].as_str().filter(valid) else { return Err(bad(400, "token ungültig")) };
    let sessions = list_sessions(token_from(&h).as_deref())?;
    register_device(token, sessions.iter().find(|s| s.current).map(|s| s.id.as_str()))?;
    no_content()
}

/// Gerät abmelden (z. B. beim Abmelden in der App); das Token steht URL-kodiert im Pfad.
async fn unregister(Path(token): Path<String>) -> Api {
    unregister_device(&token)?;
    no_content()
}
