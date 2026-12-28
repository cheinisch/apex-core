//! Telegram-Bot als Ausgangskanal: Apex schickt Nachrichten an einen Chat (z. B. Warnungen, Ergebnisse).
//! Token und Chat-ID liegen in einer eigenen Zeile (id='telegram') der Tabelle `settings`. Diese Zeile
//! liefert `GET /settings` nicht aus, der Token geht also nie an den Browser.

use crate::http::{body_json, secs, HTTP};
use crate::util::*;
use crate::{db, re};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const API: &str = "https://api.telegram.org";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramConfig {
    pub token: String,
    pub chat_id: String,
    #[serde(default)]
    pub bot_name: Option<String>,
}

/// Fehlermeldung für ungültige Eingaben.
pub fn check_input(token: &str, chat_id: &str) -> Res<()> {
    if !re!(r"^\d{5,}:[A-Za-z0-9_-]{20,}$").is_match(token) {
        return fail("Bot-Token sieht nicht richtig aus (Form 123456:ABC…)");
    }
    if !re!(r"^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,})$").is_match(chat_id) {
        return fail("Chat-ID fehlt oder ist ungültig (Zahl oder @kanal)");
    }
    Ok(())
}

pub fn telegram_config() -> Option<TelegramConfig> {
    let c: TelegramConfig = serde_json::from_str(&db::setting("telegram").ok()??).ok()?;
    (!c.token.is_empty() && !c.chat_id.is_empty()).then_some(c)
}
pub fn save(cfg: &TelegramConfig) -> Res<()> {
    db::set_setting("telegram", &serde_json::to_string(cfg)?)
}

/// Ruft eine Bot-Methode auf. `timeout_s` größer wählen, wenn Telegram auf Antwort warten lässt (getUpdates).
pub async fn call(token: &str, method: &str, body: &Value, timeout_s: u64) -> Res<Value> {
    let r = HTTP.post(format!("{API}/bot{token}/{method}")).json(body).timeout(secs(timeout_s)).send().await?;
    let status = r.status();
    let mut v = body_json(r).await.unwrap_or(Value::Null);
    if !status.is_success() || v["ok"] != json!(true) {
        return fail(v["description"].as_str().map_or_else(|| format!("Telegram antwortet mit {}", status.as_u16()), String::from));
    }
    Ok(v["result"].take())
}

/// Prüft den Token über `getMe` und gibt den Benutzernamen des Bots zurück.
pub async fn verify_bot(token: &str) -> Res<String> {
    let me = call(token, "getMe", &json!({}), 15).await?;
    Ok(me["username"].as_str().or(me["first_name"].as_str()).unwrap_or("Bot").into())
}

/// Schickt eine Nachricht an den gespeicherten Chat. `extra` sind weitere sendMessage-Felder (z. B. reply_markup).
pub async fn send_telegram(text: &str, extra: Value) -> Res<()> {
    let Some(cfg) = telegram_config() else { return fail("Telegram ist nicht verbunden") };
    let mut body = obj(json!({ "chat_id": cfg.chat_id, "text": cut(text, 4000) }));
    body.extend(obj(extra));
    call(&cfg.token, "sendMessage", &Value::Object(body), 15).await?;
    Ok(())
}
