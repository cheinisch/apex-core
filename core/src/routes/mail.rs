//! Postfach-Anbindung (nur lesend): Status ohne Passwort, Verbinden (Zugangsdaten werden geprüft), Trennen, Nachrichten lesen.

use super::Params;
use crate::mail::*;
use crate::secret_box::key_missing;
use crate::util::*;
use crate::{db, re};
use axum::extract::Path;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/mail", get(|| async { ok(status()) }).post(connect).delete(disconnect))
        .route("/mail/test", post(test))
        .route("/mail/messages", get(messages))
        .route("/mail/messages/{uid}", get(message))
}

fn status() -> Value {
    let c = mail_config();
    json!({
        "configured": c.is_some(),
        "keyMissing": key_missing(),
        "host": c.as_ref().map_or("", |c| &c.host),
        "port": c.as_ref().map_or(993, |c| c.port),
        "ssl": c.as_ref().is_none_or(|c| c.ssl),
        "username": c.as_ref().map_or("", |c| &c.username),
    })
}

/// `{host, port, ssl, username, password}` → Status plus Ordnerliste; prüft die Zugangsdaten, speichert nur bei Erfolg.
async fn connect(JsonBody(b): JsonBody) -> Api {
    let cfg = parse_input(&b).or_status(400)?;
    if key_missing() {
        return Err(bad(503, "APEX_SECRET_KEY ist im Core nicht gesetzt; ohne Schlüssel werden keine Zugangsdaten gespeichert"));
    }
    let r = verify(&cfg).await.map_err(|e| bad(502, format!("Postfach nicht erreichbar oder Zugangsdaten falsch ({e})")))?;
    save(&cfg)?;
    let mut out = status();
    out["folders"] = r["folders"].clone();
    ok(out)
}

async fn test() -> Api {
    let Some(cfg) = mail_config() else { return Err(bad(400, NOT_CONNECTED)) };
    ok(json!({ "ok": true, "folders": verify(&cfg).await.or_status(502)?["folders"] }))
}

async fn disconnect() -> Api {
    db::clear_setting("mail")?;
    no_content()
}

fn folder(q: &Params) -> String {
    q.get("folder").filter(|f| !f.trim().is_empty() && len(f) <= 200).map_or("INBOX", |f| f.trim()).to_string()
}
fn read_error(e: Fail) -> ApiError {
    bad(if e.0 == NOT_CONNECTED { 400 } else { 502 }, e.0)
}

/// Neueste Nachrichten des Ordners (Standard INBOX), neueste zuerst.
async fn messages(q: Params) -> Api {
    let limit = q.get("limit").and_then(|l| number_of(l)).filter(|l| *l != 0.0).unwrap_or(20.0).clamp(1.0, 50.0);
    ok(list(&folder(&q), limit as u32).await.map_err(read_error)?)
}

/// Eine Nachricht als Klartext; die Nachricht bleibt ungelesen.
async fn message(Path(uid): Path<String>, q: Params) -> Api {
    let number = re!(r"^\d{1,10}$").is_match(&uid).then(|| uid.parse::<u64>().ok()).flatten().filter(|n| *n >= 1);
    let Some(uid) = number else { return Err(bad(400, "ungültige Nachrichten-Nummer")) };
    ok(read(&folder(&q), uid).await.map_err(read_error)?)
}
