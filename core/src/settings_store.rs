//! Einstellungen des Dashboards als ein JSON-Objekt in SQLite (Tabelle `settings`, Zeile `app`).
//! Der Core kennt die einzelnen Felder nur dort, wo er sie braucht (Ollama-Adresse, Modell, ...).

use crate::db;
use crate::util::{cut, parse_json, squash, Res};
use serde_json::{json, Value};

/// Lesen mit Fehler; vor dem Schreiben zu verwenden, damit ein Lesefehler nie die Einstellungen leert.
pub fn load() -> Res<Value> {
    let raw = db::setting("app")?;
    Ok(raw.and_then(|d| parse_json(d.as_bytes()).ok()).filter(Value::is_object).unwrap_or_else(|| json!({})))
}

pub fn read() -> Value {
    load().unwrap_or_else(|e| {
        eprintln!("Einstellungen nicht lesbar: {e}");
        json!({})
    })
}

pub fn write(v: &Value) -> Res<()> {
    db::set_setting("app", &v.to_string())
}

/// Schalter, der ohne Eintrag an ist.
pub fn enabled(key: &str) -> bool {
    read()[key] != json!(false)
}

/// Name des Assistenten aus den Einstellungen; leer = „Apex“.
pub fn assistant_name() -> String {
    let name = squash(read()["assistantName"].as_str().unwrap_or(""));
    if name.is_empty() {
        "Apex".into()
    } else {
        cut(&name, 40).to_string()
    }
}
