//! Postfach (IMAP) im Core: Zugangsdaten liegen verschlüsselt (AES-256-GCM) in der Zeile `mail` der Tabelle
//! `settings`; `GET /settings` liefert sie nicht aus. Der Schlüssel kommt aus `APEX_SECRET_KEY` und liegt nicht in
//! der Datenbank. Ohne Schlüssel wird nichts gespeichert.
//! Lesen übernimmt der Python-Dienst `tools/` (app/mail_client.py); der Core reicht Zugangsdaten nur pro Anfrage durch.

use crate::db;
use crate::http::{secs, tools_call};
use crate::secret_box::{decrypt, encrypt};
use crate::util::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const NOT_CONNECTED: &str = "Postfach ist nicht verbunden";
const TIMEOUT_S: u64 = 45;

#[derive(Clone, Serialize, Deserialize)]
pub struct MailConfig {
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "yes")]
    pub ssl: bool,
    pub username: String,
    pub password: String,
}
fn default_port() -> u16 {
    993
}
fn yes() -> bool {
    true
}

pub fn mail_config() -> Option<MailConfig> {
    let raw = db::setting("mail").ok()??;
    let c: MailConfig = serde_json::from_str(&decrypt(&raw).ok()?).ok()?;
    (!c.host.is_empty() && !c.username.is_empty() && !c.password.is_empty()).then_some(c)
}
pub fn save(cfg: &MailConfig) -> Res<()> {
    db::set_setting("mail", &encrypt(&serde_json::to_string(cfg)?)?)
}

/// Prüft die Eingabe `{host, port, ssl, username, password}`.
pub fn parse_input(b: &Value) -> Res<MailConfig> {
    let host = text(b, "host");
    if host.is_empty() || host.contains(char::is_whitespace) {
        return fail("Server fehlt oder enthält Leerzeichen");
    }
    let port = if b["port"].is_null() { Some(993.0) } else { to_num(&b["port"]) };
    let Some(port) = port.filter(|p| p.fract() == 0.0 && (1.0..=65535.0).contains(p)) else {
        return fail("Port muss zwischen 1 und 65535 liegen");
    };
    let username = text(b, "username");
    if username.is_empty() {
        return fail("Benutzername fehlt");
    }
    let password = b["password"].as_str().unwrap_or("").to_string();
    if password.trim().is_empty() {
        return fail("Passwort fehlt");
    }
    Ok(MailConfig { host, port: port as u16, ssl: b["ssl"] != json!(false), username, password })
}

async fn with_config(path: &str, extra: Value) -> Res<Value> {
    let Some(cfg) = mail_config() else { return fail(NOT_CONNECTED) };
    let mut body = obj(json!({ "cfg": cfg }));
    body.extend(obj(extra));
    tools_call(path, &Value::Object(body), secs(TIMEOUT_S)).await
}

/// `{folders}`
pub async fn verify(cfg: &MailConfig) -> Res<Value> {
    tools_call("/mail/verify", &json!(cfg), secs(TIMEOUT_S)).await
}
pub async fn list(folder: &str, limit: u32) -> Res<Value> {
    Ok(with_config("/mail/messages", json!({ "folder": folder, "limit": limit })).await?["messages"].take())
}
pub async fn read(folder: &str, uid: u64) -> Res<Value> {
    with_config("/mail/message", json!({ "folder": folder, "uid": uid })).await
}
/// Nachrichten eines Zeitraums (`since` einschließlich, `before` ausschließlich; YYYY-MM-DD). Neueste zuerst.
pub async fn period(folder: &str, since: &str, before: &str, limit: u32) -> Res<Value> {
    Ok(with_config("/mail/period", json!({ "folder": folder, "since": since, "before": before, "limit": limit })).await?["messages"].take())
}
