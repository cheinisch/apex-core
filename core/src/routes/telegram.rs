//! Telegram-Anbindung: Status, Verbinden (Token wird geprüft), Testnachricht, Trennen.

use crate::db;
use crate::settings_store::assistant_name;
use crate::telegram::*;
use crate::util::*;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/telegram/status", get(|| async { ok(status()) }))
        .route("/telegram", post(connect).delete(disconnect))
        .route("/telegram/test", post(test))
}

/// Status ohne Token.
fn status() -> Value {
    let c = telegram_config();
    json!({ "configured": c.is_some(), "chatId": c.as_ref().map(|c| &c.chat_id), "botName": c.as_ref().and_then(|c| c.bot_name.as_ref()) })
}

/// `{token, chatId}` → Status; prüft den Token bei Telegram, 400 bei ungültiger Eingabe, 502 wenn Telegram scheitert.
async fn connect(JsonBody(b): JsonBody) -> Api {
    let (token, chat_id) = (text(&b, "token"), text(&b, "chatId"));
    check_input(&token, &chat_id).or_status(400)?;
    let bot_name = Some(verify_bot(&token).await.or_status(502)?);
    save(&TelegramConfig { token, chat_id, bot_name })?;
    ok(status())
}

async fn test() -> Api {
    send_telegram(&format!("{} ist verbunden ✓", assistant_name()), json!({})).await.or_status(502)?;
    ok(json!({ "ok": true }))
}

async fn disconnect() -> Api {
    db::clear_setting("telegram")?;
    no_content()
}
