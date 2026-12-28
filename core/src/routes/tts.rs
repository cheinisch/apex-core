//! Sprachausgabe über Voicebox (Qwen3-TTS) oder einen OpenAI-kompatiblen Dienst. Der Browser spricht den Dienst nie
//! direkt an: der Core holt das Audio, misst die Zeit und reicht beides durch. Adresse und Stimme stehen in den
//! Einstellungen (`voiceboxHost`, `voiceboxPort`, `voiceboxVoice` bzw. `openaiTts…`).

use super::openai_key::key_routes;
use super::Params;
use crate::http::{body_json, secs, HTTP};
use crate::openai_tts::{self, with_key};
use crate::search::host_url;
use crate::settings_store;
use crate::util::*;
use axum::body::Body;
use axum::response::Response;
use axum::routing::{get, post};
use axum::Router;
use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::LazyLock;
use std::time::Instant;

const MAX_TEXT: usize = 1000;
const MAX_RUNS: usize = 20;

/// Sprachen, die Voicebox kennt (Kürzel wie in der Voicebox-API).
const LANGUAGES: [&str; 23] =
    ["zh", "en", "ja", "ko", "de", "fr", "ru", "pt", "es", "it", "he", "ar", "da", "el", "fi", "hi", "ms", "nl", "no", "pl", "sv", "sw", "tr"];

pub fn router() -> Router {
    Router::new().route("/tts/status", get(status)).route("/tts/speak", post(speak)).route("/tts/stats", get(stats)).merge(key_routes(
        "/tts/openai/key",
        "openaiTts",
        || openai_tts::config().url,
    ))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    at: String,
    voice: String,
    language: String,
    chars: usize,
    /// Dauer, bis das Audio da war (ms).
    gen_ms: u64,
    /// Länge des Audios (ms), leer wenn das Format unbekannt ist.
    audio_ms: Option<u64>,
    /// Echtzeitfaktor: Erzeugungszeit / Audiolänge; unter 1 ist schneller als Echtzeit.
    rtf: Option<Value>,
    /// Das Modell war vor der Anfrage nicht geladen (erste Anfrage dauert dann länger).
    cold_start: bool,
}
static RUNS: Mutex<Vec<Run>> = Mutex::new(vec![]);

pub fn voicebox_url() -> Option<String> {
    host_url("voiceboxHost", "voiceboxPort")
}

async fn voicebox(base: &str, path: &str, timeout_s: u64) -> Res<Value> {
    let r = HTTP.get(format!("{base}{path}")).timeout(secs(timeout_s)).send().await?;
    if !r.status().is_success() {
        return fail(format!("Voicebox antwortet mit {}", r.status().as_u16()));
    }
    body_json(r).await
}

/// Länge einer WAV-Datei in Millisekunden aus dem Header; `None`, wenn es keine lesbare WAV-Datei ist.
fn wav_duration_ms(b: &[u8]) -> Option<u64> {
    let int = |at: usize| Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?) as usize);
    if b.len() < 44 || &b[..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let (mut byte_rate, mut pos) = (0, 12);
    while pos + 8 <= b.len() {
        let size = int(pos + 4)?;
        match &b[pos..pos + 4] {
            b"fmt " => byte_rate = int(pos + 16)?,
            b"data" => {
                // Bei gestreamten Dateien steht oft 0 oder 0xFFFFFFFF; dann gilt der Rest der Datei.
                let rest = b.len() - (pos + 8);
                let bytes = if size == 0 || size > rest { rest } else { size };
                return (byte_rate > 0).then(|| (bytes as f64 / byte_rate as f64 * 1000.0).round() as u64);
            }
            _ => {}
        }
        pos += 8 + size + size % 2;
    }
    None
}

/// Anbieter der Anfrage (die Einstellungsfenster testen ihren eigenen), sonst der aktive aus den Einstellungen.
fn use_openai(requested: Option<&str>) -> bool {
    match requested {
        Some("openai") => true,
        Some("voicebox") => false,
        _ => settings_store::read()["ttsProvider"] == json!("openai"),
    }
}

/// Zustand des Anbieters und die verfügbaren Stimmen; 400 ohne Adresse, 502 wenn nicht erreichbar.
async fn status(q: Params) -> Api {
    if use_openai(q.get("provider").map(String::as_str)) {
        let url = openai_tts::config().url;
        if url.is_empty() {
            return Err(bad(400, "Keine Adresse für die OpenAI-kompatible Sprachausgabe hinterlegt"));
        }
        let profiles = openai_tts::voices(&url).await.map_err(|e| bad(502, format!("Sprachausgabe nicht erreichbar: {e}")))?;
        return ok(json!({
            "reachable": true, "healthy": true, "modelLoaded": true, "gpu": null, "vramMb": null, "backend": "openai", "profiles": profiles,
        }));
    }
    let Some(base) = voicebox_url() else { return Err(bad(400, "Keine Voicebox-Adresse hinterlegt")) };
    let (health, profiles) = tokio::try_join!(voicebox(&base, "/health", 15), voicebox(&base, "/profiles", 15))
        .map_err(|e| bad(502, format!("Voicebox nicht erreichbar: {e}")))?;
    let profiles: Vec<Value> = profiles
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| json!({ "id": p["id"], "name": p["name"], "language": p["language"].as_str().unwrap_or("") }))
        .collect();
    ok(json!({
        "reachable": true,
        "healthy": health["status"] == json!("healthy"),
        "modelLoaded": health["model_loaded"] == json!(true),
        "gpu": (health["gpu_available"] == json!(true)).then(|| health["gpu_type"].as_str().unwrap_or("GPU")),
        "vramMb": health["vram_used_mb"].as_f64().map(|v| num(v.round())),
        "backend": health["backend_variant"],
        "profiles": profiles,
    }))
}

/// Gewählte Sprache: Anfrage, sonst Einstellung, sonst Deutsch; `None` bei unbekanntem Kürzel.
fn pick_language(b: &Value) -> Option<String> {
    let choice = [text(b, "language"), text(&settings_store::read(), "voiceboxLanguage"), "de".into()].into_iter().find(|l| !l.is_empty())?;
    Some(choice.to_lowercase()).filter(|l| LANGUAGES.contains(&l.as_str()))
}

/// Aussprache für alle Clients: „21.5 °C“ → „21,5 Grad Celsius“ (Dezimalpunkt → Komma, nicht bei Datum oder 1.299).
fn spoken(text: &str) -> String {
    use fancy_regex::Regex;
    static RULES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            (r"(?<![0-9.])([0-9]+)\.([0-9]{1,2})(?![0-9]|\.[0-9])", "$1,$2"),
            (r"\s*(?:[°º˚]\s*C(?:elsius)?|℃)(?!\p{L})", " Grad Celsius"),
            (r"\s*(?:[°º˚]\s*F(?:ahrenheit)?|℉)(?!\p{L})", " Grad Fahrenheit"),
            (r"\bGrad C(?!\p{L})", "Grad Celsius"),
            (r"\s*[°º˚]", " Grad"),
        ]
        .map(|(p, to)| (Regex::new(p).expect("gültiger Ausdruck"), to))
        .into()
    });
    RULES.iter().fold(text.to_string(), |t, (r, to)| r.replace_all(&t, *to).into_owned()).trim().to_string()
}

/// Eine laufende Sprachausgabe; `done` misst sie, sobald das ganze Audio da ist.
struct Speech {
    voice: String,
    language: String,
    chars: usize,
    cold_start: bool,
    started: Instant,
}
impl Speech {
    fn done(self, audio: &[u8]) -> Run {
        let gen_ms = self.started.elapsed().as_millis() as u64;
        let audio_ms = wav_duration_ms(audio);
        let rtf = audio_ms.filter(|a| *a > 0).map(|a| num((gen_ms as f64 / a as f64 * 100.0).round() / 100.0));
        let run =
            Run { at: now_iso(), voice: self.voice, language: self.language, chars: self.chars, gen_ms, audio_ms, rtf, cold_start: self.cold_start };
        let mut runs = RUNS.lock();
        runs.insert(0, run.clone());
        runs.truncate(MAX_RUNS);
        run
    }
}

/// Text sprechen: `{text, voice?, language?}` → Audio (`audio/wav`). Die Messung steht in den Kopfzeilen
/// `X-Tts-Gen-Ms`, `X-Tts-Audio-Ms`, `X-Tts-Rtf`, `X-Tts-Cold` und `X-Tts-Chars`.
/// Mit `stream: true` reicht der Core das Audio durch, während es ankommt (ohne Messwerte in den Kopfzeilen).
/// Hört der Client auf zuzuhören, endet auch die Erzeugung (siehe `outlive_client` in main.rs).
async fn speak(JsonBody(b): JsonBody) -> Api {
    let openai = use_openai(b["provider"].as_str());
    let cfg = openai_tts::config();
    let base = if openai { cfg.url.clone() } else { voicebox_url().unwrap_or_default() };
    if base.is_empty() {
        return Err(bad(400, "Keine Adresse für die Sprachausgabe hinterlegt"));
    }
    let label = if openai { "Sprachausgabe" } else { "Voicebox" };
    let input = spoken(&text(&b, "text"));
    if input.is_empty() {
        return Err(bad(400, "Kein Text angegeben"));
    }
    if len(&input) > MAX_TEXT {
        return Err(bad(400, format!("Text zu lang (höchstens {MAX_TEXT} Zeichen)")));
    }
    let saved = if openai { cfg.voice } else { text(&settings_store::read(), "voiceboxVoice") };
    let voice = Some(text(&b, "voice")).filter(|v| !v.is_empty()).unwrap_or(saved);
    if voice.is_empty() {
        return Err(bad(400, "Keine Stimme gewählt"));
    }
    if openai && cfg.model.is_empty() {
        return Err(bad(400, "Kein Modell angegeben"));
    }
    // Die OpenAI-Route kennt keine Sprache; sie ergibt sich aus Text und Stimme.
    let language = if openai { String::new() } else { pick_language(&b).ok_or_else(|| bad(400, "Unbekannte Sprache"))? };

    // Vorher kurz fragen, ob das Modell geladen ist: Nur so lässt sich ein Kaltstart von einem langsamen Lauf trennen.
    let cold_start = !openai && voicebox(&base, "/health", 5).await.is_ok_and(|h| h["model_loaded"] != json!(true));

    // `/generate/stream` statt der OpenAI-Route: nur sie nimmt die Sprache an (die andere ignoriert sie stillschweigend).
    let req = if openai {
        let body = json!({ "model": cfg.model, "input": input, "voice": voice, "response_format": "wav" });
        with_key(HTTP.post(format!("{base}/audio/speech")).json(&body), "openaiTts", &base)
    } else {
        HTTP.post(format!("{base}/generate/stream")).json(&json!({ "profile_id": voice, "text": input, "language": language }))
    };
    let speech = Speech { voice, language: language.clone(), chars: len(&input), cold_start, started: Instant::now() };
    let down = |e: reqwest::Error| bad(502, format!("{label} nicht erreichbar: {}", Fail::from(e)));
    let r = req.timeout(secs(180)).send().await.map_err(down)?;
    if !r.status().is_success() {
        let status = r.status().as_u16();
        let detail = r.text().await.unwrap_or_default();
        let detail = cut(&detail, 200);
        return Err(bad(
            502,
            if detail.is_empty() { format!("{label} antwortet mit {status}") } else { format!("{label} antwortet mit {status}: {detail}") },
        ));
    }
    let mime = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("audio/wav").to_string();
    let head = Response::builder().header("Content-Type", mime);
    let finished = |res: Result<Response, axum::http::Error>| res.map_err(|_| bad(502, format!("{label} lieferte unlesbare Kopfzeilen")));

    if b["stream"] == json!(true) {
        let audio = async_stream::stream! {
            let mut received: Vec<u8> = vec![];
            let mut chunks = r.bytes_stream();
            while let Some(chunk) = chunks.next().await {
                match chunk {
                    Ok(c) => {
                        received.extend_from_slice(&c);
                        yield Ok(c);
                    }
                    // Mitten im Stream bleibt nur, die Verbindung abzubrechen.
                    Err(e) => {
                        yield Err(std::io::Error::other(Fail::from(e).0));
                        return;
                    }
                }
            }
            speech.done(&received);
        };
        // `X-Accel-Buffering`: ein nginx davor soll nicht erst alles sammeln.
        return finished(head.header("Cache-Control", "no-store").header("X-Accel-Buffering", "no").body(Body::from_stream(audio)));
    }
    let audio = r.bytes().await.map_err(down)?;
    let run = speech.done(&audio);
    finished(
        head.header("X-Tts-Gen-Ms", run.gen_ms)
            .header("X-Tts-Audio-Ms", run.audio_ms.map(|a| a.to_string()).unwrap_or_default())
            .header("X-Tts-Rtf", run.rtf.map(|r| r.to_string()).unwrap_or_default())
            .header("X-Tts-Cold", if cold_start { "1" } else { "0" })
            .header("X-Tts-Chars", run.chars)
            .header("X-Tts-Language", language)
            .body(Body::from(audio)),
    )
}

/// Mittelwert, gerundet nur durch die Darstellung; leer ohne Werte.
fn average(values: impl Iterator<Item = f64>) -> Option<Value> {
    let v: Vec<f64> = values.collect();
    (!v.is_empty()).then(|| num(v.iter().sum::<f64>() / v.len() as f64))
}

/// Letzte Läufe (nur im Speicher, höchstens 20) und Mittelwerte; Kaltstarts zählen nicht in den Mittelwert.
async fn stats() -> Api {
    let runs = RUNS.lock().clone();
    let warm: Vec<&Run> = runs.iter().filter(|r| !r.cold_start).collect();
    ok(json!({
        "runs": runs,
        "average": {
            "count": warm.len(),
            "genMs": average(warm.iter().map(|r| r.gen_ms as f64)),
            "rtf": average(warm.iter().filter_map(|r| r.rtf.as_ref()?.as_f64())),
            "charsPerSecond": average(warm.iter().map(|r| if r.gen_ms > 0 { r.chars as f64 / r.gen_ms as f64 * 1000.0 } else { 0.0 })),
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aussprache() {
        assert_eq!(spoken("Es sind 21.5 °C."), "Es sind 21,5 Grad Celsius.");
        assert_eq!(spoken("am 24.12.2026 um 1.299 Euro"), "am 24.12.2026 um 1.299 Euro");
        assert_eq!(spoken("70 °F, 5 Grad C, 45°"), "70 Grad Fahrenheit, 5 Grad Celsius, 45 Grad");
    }

    #[test]
    fn wav_laenge() {
        let mut b = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\0\0\0\0".to_vec();
        b.extend(vec![0; 4000]);
        assert_eq!(wav_duration_ms(&b), Some(500));
        assert_eq!(wav_duration_ms(b"kein wav"), None);
    }
}
