//! Anbindung der Agenten. Die meisten laufen in Python (`tools/`); der Core reicht Daten durch und führt Vorschläge aus.

pub mod code;
pub mod comm;
pub mod ops;
pub mod price;
pub mod research;
pub mod specialists;
pub mod supervisor;

use crate::util::Res;
use serde_json::{json, Value};

/// Ergebnis eines Werkzeugs als JSON-Text für das Modell; ein Fehler steht darin als `error`.
pub fn tool_reply(r: Res<Value>) -> String {
    r.unwrap_or_else(|e| json!({ "error": e.0 })).to_string()
}
