//! „Wissen über mich“: eine Markdown-Datei (`data/profile.md`), die der Nutzer selbst pflegt.
//! Existiert sie nicht, ist das Wissen leer. Speichern eines leeren Textes löscht die Datei.

use crate::files::{profile_file, write_atomic};
use crate::settings_store;
use crate::util::{iso, Res};
use serde_json::{json, Value};
use std::fs;
use std::time::UNIX_EPOCH;

pub const MAX_PROFILE: usize = 20_000;

/// Inhalt der Datei, leer ohne Datei.
pub fn content() -> String {
    fs::read(profile_file()).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default()
}

/// Inhalt für Prompts: getrimmt und nur, wenn das Wissen in den Einstellungen eingeschaltet ist.
pub fn for_prompt() -> String {
    if settings_store::enabled("useProfile") {
        content().trim().to_string()
    } else {
        String::new()
    }
}

/// `{exists, content, updatedAt}`
pub fn read() -> Res<Value> {
    let file = profile_file();
    if !file.exists() {
        return Ok(json!({ "exists": false, "content": "", "updatedAt": null }));
    }
    let at = fs::metadata(&file)?.modified()?.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    Ok(json!({ "exists": true, "content": content(), "updatedAt": iso(at) }))
}

/// Schreibt die Datei atomar; leerer Text entfernt sie.
pub fn write(text: &str) -> Res<Value> {
    let file = profile_file();
    if !text.trim().is_empty() {
        write_atomic(&file, text)?;
    } else if file.exists() {
        fs::remove_file(&file)?;
    }
    read()
}
