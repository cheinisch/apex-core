//! Ausgehende HTTP-Aufrufe und der interne Python-Dienst (`tools/`).

use crate::util::{bad, fail, ok, parse_json, Api, Fail, Res};
use reqwest::{Client, Response};
use serde_json::{json, Value};
use std::sync::LazyLock;
use std::time::Duration;

/// Normale Anfragen: höchstens fünf Minuten ohne ein Lebenszeichen der Gegenstelle.
pub static HTTP: LazyLock<Client> =
    LazyLock::new(|| Client::builder().no_proxy().user_agent("apex-core").read_timeout(secs(300)).build().expect("HTTP-Client"));

/// Für lange Läufe (Supervisor); hier gilt nur die Grenze der einzelnen Anfrage.
static PATIENT: LazyLock<Client> = LazyLock::new(|| Client::builder().no_proxy().user_agent("apex-core").build().expect("HTTP-Client"));

pub static TOOLS_URL: LazyLock<String> = LazyLock::new(|| std::env::var("APEX_TOOLS_URL").unwrap_or_else(|_| "http://apex-tools:8081".into()));

pub const fn secs(n: u64) -> Duration {
    Duration::from_secs(n)
}

pub async fn body_json(r: Response) -> Res<Value> {
    parse_json(&r.bytes().await?)
}

/// Antwort lesen; bei einem Fehlerstatus die Meldung des Dienstes (`detail`), sonst `fallback` mit dem Status.
async fn tools_result(r: Response, fallback: &str) -> Res<Value> {
    let status = r.status();
    if status.is_success() {
        return body_json(r).await;
    }
    let detail = body_json(r).await.ok().and_then(|v| v["detail"].as_str().map(String::from));
    fail(detail.unwrap_or_else(|| format!("{fallback} {}", status.as_u16())))
}

pub async fn tools_get(path: &str) -> Res<Value> {
    let r = HTTP.get(format!("{}{path}", *TOOLS_URL)).send().await?;
    match r.status().as_u16() {
        404 => {
            let detail = body_json(r).await.ok().and_then(|v| v["detail"].as_str().map(String::from));
            fail(detail.unwrap_or_else(|| "Nicht gefunden".into()))
        }
        s if s >= 400 => fail(format!("Werkzeugdienst antwortet mit {s}")),
        _ => body_json(r).await,
    }
}

pub async fn tools_post(path: &str, body: &Value) -> Res<Value> {
    let r = HTTP.post(format!("{}{path}", *TOOLS_URL)).json(body).timeout(secs(130)).send().await?;
    tools_result(r, "Werkzeugdienst antwortet mit").await
}

/// Aufrufe mit Zugangsdaten (Nextcloud, Postfach).
pub async fn tools_call(path: &str, body: &Value, timeout: Duration) -> Res<Value> {
    let r = HTTP.post(format!("{}{path}", *TOOLS_URL)).json(body).timeout(timeout).send().await?;
    tools_result(r, "Fehler").await
}

/// Wie `tools_post`, aber für Aufrufe, die viele Minuten dauern dürfen (Supervisor, Agenten mit Änderungen).
pub async fn tools_post_long(path: &str, body: &Value, timeout: Duration) -> Res<Value> {
    let r = PATIENT.post(format!("{}{path}", *TOOLS_URL)).json(body).timeout(timeout).send().await.map_err(|e| {
        if e.is_timeout() {
            Fail(format!("Werkzeugdienst antwortet nicht innerhalb von {} s", timeout.as_secs()))
        } else {
            e.into()
        }
    })?;
    tools_result(r, "Werkzeugdienst antwortet mit").await
}

/// Reicht eine GET-Route des Tools-Dienstes durch. Bei einem Fehler antwortet der Core mit 502 und nennt den Grund aus der
/// Antwort des Dienstes, damit die Oberfläche zeigt, ob die Quelle, der Dienst oder eine alte Version schuld ist.
pub async fn proxy_tools_get(path: &str, error_text: &str) -> Api {
    let get = async {
        let r = HTTP.get(format!("{}{path}", *TOOLS_URL)).timeout(secs(20)).send().await?;
        tools_result(r, "Status").await
    };
    match get.await {
        Ok(v) => ok(v),
        Err(e) => Err(bad(502, format!("{error_text}: {e}"))),
    }
}

/// Ein Aufruf von `/api/chat` ohne Streaming; gibt den Text der Antwort zurück.
pub async fn ollama_once(base: &str, mut body: Value, timeout: Duration) -> Res<String> {
    body["stream"] = json!(false);
    body["think"] = json!(false);
    body["options"] = json!({ "num_ctx": *crate::ollama::NUM_CTX });
    let r = HTTP.post(format!("{base}/api/chat")).json(&body).timeout(timeout).send().await?;
    if !r.status().is_success() {
        return fail(format!("Ollama-Fehler {}", r.status().as_u16()));
    }
    Ok(body_json(r).await?["message"]["content"].as_str().unwrap_or("").to_string())
}
