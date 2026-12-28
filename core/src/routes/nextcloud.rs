//! Nextcloud-Anbindung: Status ohne Passwort, Verbinden (Zugangsdaten werden geprüft), Testen, Freigaben, Trennen.

use crate::db;
use crate::nextcloud::*;
use crate::util::*;
use axum::routing::{get, post, put};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/nextcloud", get(|| async { ok(status()) }).post(connect).delete(disconnect))
        .route("/nextcloud/test", post(test))
        .route("/nextcloud/calendars", get(calendars))
        .route("/nextcloud/access", put(access))
}

fn status() -> Value {
    let c = nextcloud_config();
    json!({ "configured": c.is_some(), "url": c.as_ref().map_or("", |c| &c.url), "username": c.as_ref().map_or("", |c| &c.username) })
}
fn connected() -> Result<NextcloudConfig, ApiError> {
    nextcloud_config().ok_or_else(|| bad(400, NOT_CONNECTED))
}

/// `{url, username, password}` → Status; prüft die Zugangsdaten bei Nextcloud, 400 bei Eingabefehlern, 502 wenn Nextcloud scheitert.
async fn connect(JsonBody(b): JsonBody) -> Api {
    let (url, username, password) = (text(&b, "url"), text(&b, "username"), b["password"].as_str().unwrap_or(""));
    check_input(&url, &username, password).or_status(400)?;
    let calendars =
        verify(&url, &username, password).await.map_err(|e| bad(502, format!("Nextcloud nicht erreichbar oder Zugangsdaten falsch ({e})")))?;
    save(&url, &username, password)?;
    let mut out = status();
    out["calendars"] = calendars;
    ok(out)
}

/// Erneut prüfen, ob die gespeicherten Zugangsdaten noch funktionieren.
async fn test() -> Api {
    let c = connected()?;
    ok(json!({ "ok": true, "calendars": verify(&c.url, &c.username, &c.password).await.or_status(502)? }))
}

/// Alle Kalender und Aufgabenlisten mit Freigabe (`read`, `write`); 400 ohne Verbindung, 502 wenn Nextcloud scheitert.
async fn calendars() -> Api {
    ok(list_calendars(connected()?).await.or_status(502)?)
}

/// `{kind, id, read, write}` → Freigabe; beides `false` nimmt die Freigabe zurück. 400 bei ungültiger Eingabe.
async fn access(JsonBody(b): JsonBody) -> Api {
    let Some(kind) = b["kind"].as_str().filter(|k| ["events", "tasks"].contains(k)) else { return Err(bad(400, "kind muss events oder tasks sein")) };
    let Some(id) = b["id"].as_str().filter(|i| !i.is_empty() && len(i) <= 500) else { return Err(bad(400, "id fehlt")) };
    let (Some(read), Some(write)) = (b["read"].as_bool(), b["write"].as_bool()) else {
        return Err(bad(400, "read und write müssen true oder false sein"));
    };
    connected()?;
    set_access(kind, id, Perm { read, write }).or_status(400)?;
    ok(json!({ "kind": kind, "id": id, "read": read, "write": write }))
}

async fn disconnect() -> Api {
    db::clear_setting("nextcloud")?;
    no_content()
}
