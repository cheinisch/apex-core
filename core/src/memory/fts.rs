//! Volltextsuche mit SQLite FTS5 und BM25-Ranking. Keine zusätzliche Abhängigkeit, immer verfügbar.

use super::backend::{memory_hash, Hit};
use crate::db;
use crate::memory_store::Memory;
use crate::re;
use crate::util::Res;
use parking_lot::Mutex;
use rusqlite::params;
use std::collections::{HashMap, HashSet};

/// Füllwörter, die als Suchbegriff nur Rauschen erzeugen (die Anfrage ist oft ein ganzer Chat-Satz).
const STOP: &str = "aber alle allem allen aller alles also auch auf aus bei bin bis bist dass dein deine dem den der des die dies diese diesem diesen dieser dieses doch dort durch ein eine einem einen einer eines einmal er es etwas euch für gegen gibt habe haben hast hat hatte hier hin ich ihr ihre im in ist ja jetzt kann kannst kein keine man mein meine mich mir mit nach nicht noch nur oder ohne sehr sein seine sich sie sind so über um und uns unter vom von vor war was wenn wer wie wir wird wo wollen zu zum zur";

/// Fingerabdrücke der Einträge im Index; `None`, bis er nach dem Start neu aufgebaut ist.
static HASHES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// FTS5-Ausdruck aus freiem Text: jedes Wort als Präfix (fängt deutsche Endungen ab), mit OR verbunden.
fn fts_query(text: &str) -> Option<String> {
    let lower = text.to_lowercase();
    let mut tokens: Vec<&str> = vec![];
    for w in re!(r"[\p{L}\p{N}]+").find_iter(&lower).map(|m| m.as_str()) {
        if tokens.len() < 12 && w.chars().count() >= 2 && !STOP.split(' ').any(|s| s == w) && !tokens.contains(&w) {
            tokens.push(w);
        }
    }
    (!tokens.is_empty()).then(|| tokens.iter().map(|t| format!("\"{t}\"*")).collect::<Vec<_>>().join(" OR "))
}

fn delete_row(id: &str) -> Res<()> {
    db::run("DELETE FROM memory_fts WHERE id = ?", [id])?;
    Ok(())
}
fn insert_row(m: &Memory) -> Res<()> {
    delete_row(&m.id)?;
    db::run("INSERT INTO memory_fts (id, title, content, tags) VALUES (?, ?, ?, ?)", params![m.id, m.title, m.content, m.tags.join(" ")])?;
    Ok(())
}

pub fn store(m: &Memory) -> Res<()> {
    db::transaction(|| insert_row(m))?;
    if let Some(h) = HASHES.lock().as_mut() {
        h.insert(m.id.clone(), memory_hash(m));
    }
    Ok(())
}

pub fn delete(id: &str) -> Res<()> {
    delete_row(id)?;
    if let Some(h) = HASHES.lock().as_mut() {
        h.remove(id);
    }
    Ok(())
}

pub fn retrieve(query: &str, limit: usize) -> Vec<Hit> {
    let Some(q) = fts_query(query) else { return vec![] };
    // bm25-Gewichte je Spalte (id, title, content, tags): Titel zählt am meisten, dann Schlagworte.
    let sql = "SELECT id, bm25(memory_fts, 0.0, 5.0, 1.0, 2.0) AS rank FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rank LIMIT ?";
    db::rows(sql, params![q, limit as i64], |r| Ok(Hit { id: r.get(0)?, score: -r.get::<_, f64>(1)? })).unwrap_or_else(|e| {
        eprintln!("Gedächtnissuche (FTS) fehlgeschlagen: {e}");
        vec![]
    })
}

/// Index mit den Erinnerungen abgleichen (fehlende ergänzen, geänderte ersetzen, verwaiste entfernen).
/// Beim ersten Abgleich nach dem Start wird er komplett neu aufgebaut (die Dateien sind die Quelle).
pub fn sync(all: &[Memory]) -> Res<()> {
    let mut hashes = HASHES.lock();
    let old = hashes.clone();
    let next: HashMap<String, String> = all.iter().map(|m| (m.id.clone(), memory_hash(m))).collect();
    db::transaction(|| {
        match &old {
            None => {
                db::run("DELETE FROM memory_fts", [])?;
            }
            Some(o) => {
                let keep: HashSet<&String> = next.keys().collect();
                for id in o.keys().filter(|id| !keep.contains(id)) {
                    delete_row(id)?;
                }
            }
        }
        for m in all {
            if old.as_ref().and_then(|o| o.get(&m.id)) != next.get(&m.id) {
                insert_row(m)?;
            }
        }
        Ok(())
    })?;
    *hashes = Some(next);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn suchausdruck() {
        assert_eq!(super::fts_query("Was ist mein Lieblings-Kaffee?").as_deref(), Some("\"lieblings\"* OR \"kaffee\"*"));
        assert_eq!(super::fts_query("und wie?"), None);
    }
}
