//! Assistent für „Wissen über mich“: nimmt eine Nachricht des Nutzers entgegen und schlägt eine
//! geänderte Fassung der Markdown-Datei vor. Gespeichert wird nichts hier – der Vorschlag landet im
//! Editor, der Nutzer speichert selbst.

use crate::http::{ollama_once, secs};
use crate::ollama;
use crate::profile_store::{content, MAX_PROFILE};
use crate::prompts::PROFILE_RULES;
use crate::util::*;
use serde_json::{json, Value};

/// `{reply, content}`; `content` ist die vollständige neue Fassung oder `null`, wenn nichts geändert werden soll.
pub async fn assist_profile(message: &str, history: Vec<Value>) -> Res<Value> {
    let current = content();
    let shown = if current.trim().is_empty() { "(noch leer – die Datei ist noch nicht angelegt)" } else { &current };
    let mut turns = history;
    turns.push(json!({ "role": "user", "content": message }));
    let v = ask_model(&format!("{PROFILE_RULES}\n\nAktuelle Fassung der Datei:\n{shown}"), turns).await?;
    let reply = text(&v, "reply");
    let next = v["content"].as_str().filter(|c| !c.trim().is_empty() && len(c) <= MAX_PROFILE);
    Ok(json!({ "reply": if reply.is_empty() { "Ok." } else { &reply }, "content": next }))
}

/// Ein JSON-Aufruf des Chat-Modells mit Systemprompt; gibt das gelesene JSON zurück.
pub async fn ask_model(system: &str, turns: Vec<Value>) -> Res<Value> {
    let model = ollama::settings_model();
    if model.is_empty() {
        return fail("Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren.");
    }
    let mut messages = vec![json!({ "role": "system", "content": system })];
    messages.extend(turns);
    let raw = ollama_once(&ollama::url(), json!({ "model": model, "format": "json", "messages": messages }), secs(180)).await?;
    serde_json::from_str(&raw).map_err(|_| Fail("Die Antwort des Modells war kein lesbares JSON.".into()))
}
