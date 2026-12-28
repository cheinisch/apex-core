//! Gedächtnis-Agent: prüft nach jeder fertigen Chat-Antwort, ob der Nutzer etwas Dauerhaftes und
//! Wichtiges gesagt hat (Vorlieben, Pläne, Entscheidungen, Projekte, ausdrückliche „merk dir“-Wünsche).
//! Nur dann entsteht eine Erinnerung (source: "auto"). Läuft im Hintergrund, blockiert den Chat nicht.

use crate::agent_status::{agent_model, begin_run};
use crate::http::{ollama_once, secs};
use crate::memory_store::{self, Memory};
use crate::prompts::MEMORY_SYSTEM;
use crate::util::*;
use crate::{ollama, re};
use serde_json::{json, Value};

const MIN_IMPORTANCE: f64 = 4.0;
const MAX_TITLE: usize = 80;
const MAX_CONTENT: usize = 600;
const MAX_TEXT: usize = 4000;

/// Zweite Sperre neben dem Prompt: Zugangsdaten sowie Gesundheits-, Finanz-, Religions- und
/// Politikbezug werden nie gespeichert, auch wenn das Modell sie vorschlägt.
const SENSITIVE: &str = concat!(
    "(?i)",
    r"passwort|password|passwd|token|api[-_ ]?key|secret|zugangsdaten|\bpin\b|",
    r"iban|kreditkarte|kontonummer|kontostand|schulden|gehalt|steuernummer|ausweis|sozialversicherung|",
    r"gesundheit|gesund|krank|diagnos|medikament|tablette|blutdruck|allergie|arzt|therap|depress|schwanger|psych|",
    r"religion|kirche|moschee|synagoge|glaube|politisch|partei|wähl|homosexuell|schwul|lesbisch|bisexuell|transgender|sexuell|herkunft|ethnie",
);

fn clip(s: &str, n: usize) -> String {
    let c = cut(s, n);
    if c.len() < s.len() {
        format!("{c}…")
    } else {
        s.into()
    }
}

/// Prüft einen abgeschlossenen Austausch und speichert ggf. eine Erinnerung.
pub async fn review_exchange(user_text: String, answer: String, project: Option<String>) {
    let run = begin_run("memory", "Prüft Gespräch auf Wichtiges");
    // Ein Fehler steht in der Aktivitätsliste, mehr passiert nicht.
    let _ = run.end(review(&user_text, &answer, project).await);
}

async fn review(user_text: &str, answer: &str, project: Option<String>) -> Res<()> {
    if len(user_text.trim()) < 10 {
        return Ok(());
    }
    let existing = memory_store::list();
    let known: Vec<String> = existing.iter().take(100).map(|m| format!("- {}: {}", m.title, m.content)).collect();
    let prompt = format!(
        "Vorhandene Erinnerungen:\n{}\n\nNachricht des Nutzers:\n{}\n\nAntwort des Assistenten (nur zum Verständnis, nicht speichern):\n{}",
        if known.is_empty() { "(keine)".into() } else { known.join("\n") },
        clip(user_text, MAX_TEXT),
        clip(answer, MAX_TEXT)
    );
    let body = json!({
        "model": agent_model("memory"), "format": "json",
        "messages": [{ "role": "system", "content": MEMORY_SYSTEM }, { "role": "user", "content": prompt }],
    });
    let raw = ollama_once(&ollama::url(), body, secs(120)).await?;
    let v: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
    if v["save"] != json!(true) || v["importance"].as_f64().unwrap_or(0.0) < MIN_IMPORTANCE {
        return Ok(());
    }
    let title = clip(&text(&v, "title"), MAX_TITLE);
    let content = clip(&text(&v, "content"), MAX_CONTENT);
    let tags: Vec<String> = strings(&v["tags"]).into_iter().take(4).collect();
    if title.is_empty() || content.is_empty() || re!(SENSITIVE).is_match(&format!("{title} {content} {}", tags.join(" "))) {
        return Ok(());
    }
    // Neu lesen: Während das Modell nachdachte, kann etwas dazugekommen sein.
    let lower = title.to_lowercase();
    if memory_store::list().iter().any(|m| m.title.to_lowercase() == lower || m.content == content) {
        return Ok(());
    }
    let now = now_iso();
    memory_store::write(&Memory {
        id: uuid(),
        title,
        content,
        tags: tags.iter().map(|t| t.to_lowercase()).collect(),
        source: "auto".into(),
        created_at: now.clone(),
        updated_at: now,
        project_id: project,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sperrt_vertrauliches() {
        for t in ["Mein Passwort ist x", "hat eine Allergie", "PIN 1234", "API-Key abc", "Kontostand"] {
            assert!(re!(SENSITIVE).is_match(t), "{t}");
        }
        assert!(!re!(SENSITIVE).is_match("Trinkt gern Espresso"));
    }
}
