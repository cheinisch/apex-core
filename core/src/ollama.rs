//! Ollama-Anbindung des Cores. Der Browser spricht Ollama nicht direkt an – alles läuft hier.
//! Adresse: die in den Einstellungen gespeicherte `ollamaUrl`, sonst die Umgebungsvariable `OLLAMA_URL`.

use crate::http::{body_json, ollama_once, secs, HTTP};
use crate::settings_store;
use crate::util::*;
use futures_util::StreamExt;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::sync::LazyLock;
use tokio_util::sync::CancellationToken;

/// Kontextfenster für alle Modellaufrufe. Überall gleich, sonst lädt Ollama das Modell neu.
pub static NUM_CTX: LazyLock<u32> =
    LazyLock::new(|| std::env::var("APEX_NUM_CTX").ok().and_then(|v| v.trim().parse().ok()).filter(|n| *n > 0).unwrap_or(16384));

pub fn url() -> String {
    let own = text(&settings_store::read(), "ollamaUrl");
    let u = if own.is_empty() { std::env::var("OLLAMA_URL").unwrap_or_default() } else { own };
    u.trim_end_matches('/').to_string()
}
pub fn settings_model() -> String {
    settings_store::read()["model"].as_str().unwrap_or("").to_string()
}
pub fn settings_available() -> Vec<String> {
    strings(&settings_store::read()["availableModels"])
}

async fn get_json(base: &str, path: &str) -> Res<Value> {
    let r = HTTP.get(format!("{base}{path}")).send().await?;
    if !r.status().is_success() {
        return fail(format!("Ollama antwortet mit {}", r.status().as_u16()));
    }
    body_json(r).await
}

pub async fn version(base: &str) -> Option<String> {
    get_json(base, "/api/version").await.ok()?["version"].as_str().map(String::from)
}

/// Installierte Modelle, alphabetisch.
pub async fn tags(base: &str) -> Res<Vec<Value>> {
    let mut list = get_json(base, "/api/tags").await?["models"].as_array().cloned().unwrap_or_default();
    list.sort_by(|a, b| by_name(a["name"].as_str().unwrap_or(""), b["name"].as_str().unwrap_or("")));
    Ok(list)
}

/// Satzzeichen vor Ziffern vor Buchstaben, Groß-/Kleinschreibung nur bei Gleichstand.
fn by_name(a: &str, b: &str) -> Ordering {
    let key = |s: &str| -> Vec<(u8, char)> {
        s.to_lowercase()
            .chars()
            .map(|c| {
                if c.is_alphabetic() {
                    (2, c)
                } else if c.is_numeric() {
                    (1, c)
                } else {
                    (0, c)
                }
            })
            .collect()
    };
    key(a).cmp(&key(b)).then_with(|| b.cmp(a))
}

/// Fähigkeiten eines Modells (`capabilities`); ältere Versionen ohne Feld liefern einfach nichts.
pub async fn capabilities(base: &str, model: &str) -> Vec<String> {
    let ask = async {
        let r = HTTP.post(format!("{base}/api/show")).json(&json!({ "model": model })).send().await?;
        if !r.status().is_success() {
            return Ok(vec![]);
        }
        Ok::<_, Fail>(strings(&body_json(r).await?["capabilities"]))
    };
    ask.await.unwrap_or_default()
}

/// Geladene Modelle (`/api/ps`); `None`, wenn Ollama nicht antwortet.
pub async fn running(base: &str) -> Option<Vec<String>> {
    let r = HTTP.get(format!("{base}/api/ps")).send().await.ok()?;
    if !r.status().is_success() {
        return Some(vec![]);
    }
    let v = body_json(r).await.ok()?;
    let models = v["models"].as_array().cloned().unwrap_or_default();
    Some(models.iter().flat_map(|m| [&m["name"], &m["model"]]).filter_map(|n| n.as_str().filter(|n| !n.is_empty()).map(String::from)).collect())
}

/// Lädt ein Modell in den Speicher (generate ohne Prompt laut Ollama-API).
pub async fn preload(base: &str, model: &str) -> Res<()> {
    let body = json!({ "model": model, "keep_alive": "5m", "options": { "num_ctx": *NUM_CTX } });
    HTTP.post(format!("{base}/api/generate")).json(&body).send().await?.bytes().await?;
    Ok(())
}

/// Stück einer gestreamten Antwort.
pub enum Piece<'a> {
    Thinking(&'a str),
    Token(&'a str),
}

pub struct ChatRequest<'a> {
    pub model: &'a str,
    pub messages: &'a [Value],
    pub tools: Option<&'a [Value]>,
    /// `false` oder der Aufwand `low`/`medium`/`high`.
    pub think: Value,
}

/// Antwort einer Runde: Text oder Werkzeugaufrufe (dann ist der Text meist leer).
pub struct Answer {
    pub text: String,
    pub tool_calls: Vec<Value>,
}

/// Streamt eine Chat-Antwort (NDJSON); Text und Denken gehen Stück für Stück an `on`. Bricht bei `cancel` ab.
pub async fn chat_stream(base: &str, req: ChatRequest<'_>, cancel: &CancellationToken, on: impl FnMut(Piece)) -> Res<Answer> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => fail("abgebrochen"),
        r = stream(base, req, on) => r,
    }
}

async fn stream(base: &str, req: ChatRequest<'_>, mut on: impl FnMut(Piece)) -> Res<Answer> {
    let mut body = json!({
        "model": req.model, "messages": req.messages, "stream": true,
        "options": { "num_ctx": *NUM_CTX }, "think": req.think,
    });
    if let Some(t) = req.tools.filter(|t| !t.is_empty()) {
        body["tools"] = json!(t);
    }
    let r = HTTP.post(format!("{base}/api/chat")).json(&body).send().await?;
    if !r.status().is_success() {
        let status = r.status().as_u16();
        let txt = r.text().await.unwrap_or_default();
        return fail(if txt.is_empty() { format!("Ollama-Fehler {status}") } else { format!("Ollama-Fehler {status}: {}", cut(&txt, 200)) });
    }

    let mut out = Answer { text: String::new(), tool_calls: vec![] };
    let mut buf: Vec<u8> = vec![];
    let mut chunks = r.bytes_stream();
    loop {
        let chunk = chunks.next().await.transpose()?;
        let end = chunk.is_none();
        buf.extend_from_slice(&chunk.unwrap_or_default());
        if end {
            buf.push(b'\n'); // letzte Zeile, falls sie ohne Umbruch endet
        }
        while let Some(at) = buf.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buf.drain(..=at).collect();
            if line.iter().all(u8::is_ascii_whitespace) {
                continue;
            }
            let msg = parse_json(&line)?;
            if let Some(e) = msg["error"].as_str().filter(|e| !e.is_empty()) {
                return fail(e);
            }
            let m = &msg["message"];
            if let Some(t) = m["thinking"].as_str().filter(|t| !t.is_empty()) {
                on(Piece::Thinking(t));
            }
            if let Some(t) = m["content"].as_str().filter(|t| !t.is_empty()) {
                out.text.push_str(t);
                on(Piece::Token(t));
            }
            if let Some(calls) = m["tool_calls"].as_array().filter(|c| !c.is_empty()) {
                out.tool_calls = calls.clone();
            }
        }
        if end {
            return Ok(out);
        }
    }
}

/// Ein Modellaufruf ohne Zuschauer, mit Zeitgrenze.
pub async fn complete(base: &str, model: &str, messages: &[Value], tools: Option<&[Value]>, timeout_s: u64) -> Res<Answer> {
    let req = ChatRequest { model, messages, tools, think: json!(false) };
    tokio::time::timeout(secs(timeout_s), stream(base, req, |_| {})).await.map_err(|_| Fail("Zeitüberschreitung".into()))?
}

/// Lässt aus der ersten Frage einen kurzen Titel erzeugen (ohne Streaming, ohne Denken).
pub async fn suggest_title(base: &str, model: &str, question: &str) -> Option<String> {
    let system = "Antworte ausschließlich mit einem kurzen, treffenden Titel (max. 6 Wörter) für die folgende Nachricht. \
                  Keine Anführungszeichen, kein Punkt am Ende, keine Erklärung.";
    let body = json!({ "model": model, "messages": [{ "role": "system", "content": system }, { "role": "user", "content": question }] });
    let t = ollama_once(base, body, secs(300)).await.ok()?;
    let t = t.trim().trim_start_matches(['"', '\'', '„', '“']).trim_end_matches(['"', '\'', '“']);
    (!t.is_empty()).then(|| cut(t, 80).to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn modelle_sortieren() {
        let mut v = vec!["qwen3.5:9b", "Qwen2", "gemma4", "nomic-embed-text", "gemma-x", "gemma3"];
        v.sort_by(|a, b| super::by_name(a, b));
        assert_eq!(v, ["gemma-x", "gemma3", "gemma4", "nomic-embed-text", "Qwen2", "qwen3.5:9b"]);
    }
}
