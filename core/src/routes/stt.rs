//! Spracherkennung für Aufnahmen aus dem Dashboard: Voicebox (`/transcribe`) oder ein OpenAI-kompatibler
//! Dienst (`/audio/transcriptions`). Das Audio wird nur durchgereicht, nie gespeichert.

use super::openai_key::key_routes;
use super::tts::voicebox_url;
use crate::http::{body_json, secs, HTTP};
use crate::openai_tts::{base_url, with_key};
use crate::settings_store;
use crate::util::*;
use axum::body::Bytes;
use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderMap};
use axum::routing::post;
use axum::Router;
use reqwest::multipart::{Form, Part};
use serde_json::json;

const LIMIT: usize = 15 * 1024 * 1024;

pub fn router() -> Router {
    Router::new().route("/stt/transcribe", post(transcribe).layer(DefaultBodyLimit::max(LIMIT))).merge(key_routes(
        "/stt/openai/key",
        "openaiStt",
        stt_url,
    ))
}

fn stt_url() -> String {
    base_url(&settings_store::read()["openaiSttUrl"])
}

fn extension(mime: &str) -> &str {
    match mime {
        "audio/webm" => "webm",
        "audio/ogg" => "ogg",
        "audio/mp4" => "m4a",
        "audio/mpeg" => "mp3",
        _ => "wav",
    }
}

async fn transcribe(h: HeaderMap, audio: Bytes) -> Api {
    let s = settings_store::read();
    let openai = match s["sttProvider"].as_str() {
        Some("openai") => true,
        Some("voicebox") => false,
        _ => return Err(bad(400, "Kein Dienst für die Spracherkennung gewählt")),
    };
    let base = if openai { stt_url() } else { voicebox_url().unwrap_or_default() };
    if base.is_empty() {
        return Err(bad(400, "Keine Adresse für die Spracherkennung hinterlegt"));
    }
    let model = text(&s, "openaiSttModel");
    if openai && model.is_empty() {
        return Err(bad(400, "Kein Modell für die Spracherkennung angegeben"));
    }
    let mime = h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim().to_string();
    if audio.is_empty() || !mime.starts_with("audio/") {
        return Err(bad(400, "Keine Aufnahme erhalten"));
    }

    let down = |e: Fail| bad(502, format!("Spracherkennung nicht erreichbar: {e}"));
    let file = Part::stream(audio).file_name(format!("aufnahme.{}", extension(&mime))).mime_str(&mime).map_err(|e| down(e.into()))?;
    let mut form = Form::new().part("file", file).text("language", "de");
    let mut req = HTTP.post(format!("{base}{}", if openai { "/audio/transcriptions" } else { "/transcribe" }));
    if openai {
        form = form.text("model", model);
        req = with_key(req, "openaiStt", &base);
    }
    let r = req.multipart(form).timeout(secs(120)).send().await.map_err(|e| down(e.into()))?;
    // Voicebox lädt ein fehlendes Whisper-Modell im Hintergrund und antwortet so lange mit 202.
    if r.status().as_u16() == 202 {
        return Err(bad(503, "Voicebox lädt gerade das Erkennungsmodell – gleich noch einmal versuchen"));
    }
    if !r.status().is_success() {
        return Err(bad(502, format!("Spracherkennung antwortet mit {}", r.status().as_u16())));
    }
    ok(json!({ "text": text(&body_json(r).await.map_err(down)?, "text") }))
}
