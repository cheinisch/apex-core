//! OpenAI-kompatible Sprachausgabe (`POST <url>/audio/speech`), z. B. Phonon im Heimnetz oder OpenAI.
//! Adresse, Modell und Stimme stehen in den Einstellungen; der API-Schlüssel liegt verschlüsselt in der Zeile
//! `openaiTts`, ist an die Adresse gebunden (er geht nie an eine andere) und wird nie ausgeliefert.
//! Dieselbe Ablage nutzen Spracherkennung (`openaiStt`) und Firecrawl (`firecrawl`).

use crate::http::{body_json, secs, HTTP};
use crate::secret_box::{decrypt, encrypt};
use crate::util::*;
use crate::{db, re, settings_store};
use reqwest::RequestBuilder;
use serde_json::{json, Value};

/// Basisadresse ohne Schrägstrich und Routenanhang; leer, wenn es keine http(s)-Adresse ist.
pub fn base_url(v: &Value) -> String {
    let url = v.as_str().unwrap_or("").trim().trim_end_matches('/');
    let url = url.strip_suffix("/audio/speech").or(url.strip_suffix("/audio/transcriptions")).unwrap_or(url);
    if re!(r"(?i)^https?://[^/]").is_match(url) {
        url.into()
    } else {
        String::new()
    }
}

pub struct Config {
    pub url: String,
    pub model: String,
    pub voice: String,
}

pub fn config() -> Config {
    let s = settings_store::read();
    Config { url: base_url(&s["openaiTtsUrl"]), model: text(&s, "openaiTtsModel"), voice: text(&s, "openaiTtsVoice") }
}

/// Gespeicherter Schlüssel, aber nur für genau die Adresse, für die er eingegeben wurde.
pub fn open_ai_key(row: &str, url: &str) -> Option<String> {
    let raw = db::setting(row).ok()??;
    let saved: Value = serde_json::from_str(&decrypt(&raw).ok()?).ok()?;
    let key = saved["key"].as_str().filter(|k| !k.is_empty())?;
    (saved["url"].as_str() == Some(url)).then(|| key.to_string())
}

pub fn save_key(row: &str, url: &str, key: &str) -> Res<()> {
    db::set_setting(row, &encrypt(&json!({ "url": url, "key": key }).to_string())?)
}

/// Hängt den Schlüssel dieser Adresse an die Anfrage, falls einer gespeichert ist.
pub fn with_key(req: RequestBuilder, row: &str, url: &str) -> RequestBuilder {
    match open_ai_key(row, url) {
        Some(k) => req.bearer_auth(k),
        None => req,
    }
}

/// Stimmen des Servers. `/audio/voices` gehört nicht zum OpenAI-Standard; fehlt die Route, wird nur
/// über `/models` geprüft, ob Server und Schlüssel passen, und die Stimme bleibt freie Eingabe.
pub async fn voices(url: &str) -> Res<Vec<Value>> {
    let get = |path: &str| with_key(HTTP.get(format!("{url}{path}")).timeout(secs(15)), "openaiTts", url).send();
    let r = get("/audio/voices").await?;
    if matches!(r.status().as_u16(), 404 | 405) {
        let m = get("/models").await?;
        return if m.status().is_success() { Ok(vec![]) } else { fail(format!("Der Server antwortet mit {}", m.status().as_u16())) };
    }
    if !r.status().is_success() {
        return fail(format!("Der Server antwortet mit {}", r.status().as_u16()));
    }
    let v = body_json(r).await?;
    let list = v["voices"].as_array().cloned().unwrap_or_default();
    Ok(list
        .iter()
        .filter_map(|v| {
            let id = v.as_str().or(v["id"].as_str()).or(v["name"].as_str()).filter(|i| !i.is_empty())?;
            Some(json!({ "id": id, "name": v["name"].as_str().unwrap_or(id), "language": "" }))
        })
        .collect())
}
