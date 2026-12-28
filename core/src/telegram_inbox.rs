//! Telegram als Eingangskanal für Routenfragen. Der Bot holt Nachrichten per Long-Polling (`getUpdates`) ab
//! und verarbeitet nur Nachrichten aus dem konfigurierten Chat.
//!
//! Ablauf: Eine Routenfrage („Route nach Wiesbaden“) wird vorgemerkt, der Bot bittet um den aktuellen Standort.
//! Schickt der Nutzer seinen Standort (Büroklammer → Standort, oder der Knopf „Standort senden“), rechnet der
//! Routen-Agent ab dort und antwortet im Chat. Der Standort wird nur für diese Anfrage genutzt, nicht gespeichert
//! und nicht protokolliert. Offene Fragen liegen nur im Speicher und verfallen nach zehn Minuten.

use crate::agents::specialists::{run_route_agent, Origin};
use crate::re;
use crate::telegram::{call, send_telegram, telegram_config, TelegramConfig};
use crate::util::*;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::BTreeMap;

const POLL_SECONDS: u64 = 25;
const PENDING_TTL_MS: i64 = 10 * 60_000;

/// Offene Routenfragen je Chat-ID mit Ablaufzeit.
static PENDING: Mutex<BTreeMap<String, (String, i64)>> = Mutex::new(BTreeMap::new());

fn remove_keyboard() -> Value {
    json!({ "reply_markup": { "remove_keyboard": true } })
}

async fn handle_text(chat: String, text: &str) -> Res<()> {
    if !re!(r"(?i)\b(route|routen|strecke|navigier\w*|fahr\w*|wie komme|weg nach)").is_match(text) {
        return send_telegram("Schreib z. B. „Route nach Wiesbaden“, dann frage ich nach deinem aktuellen Standort.", json!({})).await;
    }
    PENDING.lock().insert(chat, (text.into(), now_ms() + PENDING_TTL_MS));
    let keyboard = json!({ "reply_markup": {
        "keyboard": [[{ "text": "Standort senden", "request_location": true }]], "one_time_keyboard": true, "resize_keyboard": true,
    }});
    send_telegram("Dafür brauche ich deinen aktuellen Standort. Tippe unten auf „Standort senden“ oder hänge deinen Standort an.", keyboard).await
}

async fn handle_location(chat: &str, origin: Origin) -> Res<()> {
    let open = PENDING.lock().remove(chat).filter(|(_, expires)| *expires >= now_ms());
    let Some((query, _)) = open else {
        return send_telegram("Ich habe gerade keine Routenfrage offen. Schreib z. B. „Route nach Wiesbaden“.", remove_keyboard()).await;
    };
    let answer = match run_route_agent(&query, Some(origin)).await {
        Ok(r) => r["answer"].as_str().filter(|a| !a.is_empty()).unwrap_or("Dazu habe ich keine Antwort.").to_string(),
        Err(e) => format!("Die Route konnte nicht berechnet werden: {e}"),
    };
    send_telegram(&answer, remove_keyboard()).await
}

async fn handle_update(update: Value, cfg: TelegramConfig) {
    let msg = &update["message"];
    let id = msg["chat"]["id"].to_string();
    let named = msg["chat"]["username"].as_str().is_some_and(|u| format!("@{u}") == cfg.chat_id);
    if !msg.is_object() || (id != cfg.chat_id && !named) {
        return;
    }
    let done = if let (Some(lat), Some(lon)) = (msg["location"]["latitude"].as_f64(), msg["location"]["longitude"].as_f64()) {
        handle_location(&id, Origin { lat, lon }).await
    } else if let Some(text) = msg["text"].as_str().filter(|t| !t.is_empty()) {
        handle_text(id, text).await
    } else {
        Ok(())
    };
    if let Err(e) = done {
        eprintln!("[telegram] Nachricht nicht verarbeitet: {e}");
    }
}

/// Holt neue Nachrichten und verarbeitet sie nebenher; gibt den neuen Zählerstand zurück.
async fn poll(cfg: &TelegramConfig, offset: Option<i64>) -> Res<i64> {
    let next = |v: &Value| v.as_array().and_then(|a| a.last()).and_then(|u| u["update_id"].as_i64()).map(|id| id + 1);
    let Some(offset) = offset else {
        // Nachrichten vor dem Start verwerfen: nur den Zählerstand holen, damit alte Anfragen nicht nachlaufen.
        return Ok(next(&call(&cfg.token, "getUpdates", &json!({ "offset": -1, "timeout": 0 }), 15).await?).unwrap_or(0));
    };
    let body = json!({ "offset": offset, "timeout": POLL_SECONDS, "allowed_updates": ["message"] });
    let updates = call(&cfg.token, "getUpdates", &body, POLL_SECONDS + 15).await?;
    for u in updates.as_array().into_iter().flatten() {
        tokio::spawn(handle_update(u.clone(), cfg.clone()));
    }
    Ok(next(&updates).unwrap_or(offset))
}

/// Startet den Empfang im Hintergrund. Ohne verbundenen Bot wartet die Schleife und prüft dann erneut.
pub fn start() {
    tokio::spawn(async {
        let mut state: Option<(String, i64)> = None; // Token und Zählerstand
        loop {
            let Some(cfg) = telegram_config() else {
                state = None;
                sleep_ms(10_000).await;
                continue;
            };
            let offset = state.as_ref().filter(|s| s.0 == cfg.token).map(|s| s.1);
            match poll(&cfg, offset).await {
                Ok(next) => state = Some((cfg.token, next)),
                Err(e) => {
                    eprintln!("[telegram] Abruf fehlgeschlagen: {e}");
                    sleep_ms(5_000).await;
                }
            }
        }
    });
}
