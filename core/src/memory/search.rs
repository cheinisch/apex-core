//! Gedächtnissuche: Volltext (FTS5/BM25) und, wenn ein Embedding-Modell gewählt ist, zusätzlich
//! Bedeutungssuche. Sind beide aktiv, werden die Ranglisten per Reciprocal Rank Fusion gemischt.
//! Die YAML-Dateien bleiben die einzige Quelle; die Indizes werden beim ersten Aufruf und bei
//! jeder Änderung abgeglichen.

use super::backend::reciprocal_rank_fusion;
use super::{fts, vector};
use crate::memory_store::Memory;
use crate::util::Res;

/// Eintrag nach dem Schreiben in alle Indizes aufnehmen (in den Vektor-Index nur im Hintergrund).
pub fn index_memory(m: &Memory) {
    if let Err(e) = fts::store(m) {
        eprintln!("Gedächtnis-Index (FTS): {e}");
    }
    if vector::available() {
        tokio::spawn(vector::store(m.clone()));
    }
}

pub fn unindex_memory(id: &str) {
    if let Err(e) = fts::delete(id).and_then(|()| vector::delete(id)) {
        eprintln!("Gedächtnis-Index entfernen: {e}");
    }
}

/// Die besten Erinnerungen zu einer Anfrage, beste zuerst. `all` sind alle vorhandenen Erinnerungen
/// (für den Indexabgleich), `allow` schränkt die Treffer ein (z. B. auf ein Projekt).
pub async fn search_memories(query: &str, all: &[Memory], limit: usize, allow: impl Fn(&Memory) -> bool) -> Res<Vec<Memory>> {
    let q = query.trim();
    if q.is_empty() || all.is_empty() {
        return Ok(vec![]);
    }
    fts::sync(all)?;
    let mut ranked = fts::retrieve(q, limit * 4);
    if vector::available() {
        vector::sync(all)?;
        ranked = reciprocal_rank_fusion(vec![ranked, vector::retrieve(q, limit * 4).await]);
    }
    Ok(ranked.iter().filter_map(|h| all.iter().find(|m| m.id == h.id)).filter(|m| allow(m)).take(limit).cloned().collect())
}
