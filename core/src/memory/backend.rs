//! Gemeinsames der Such-Backends. Die Wahrheit bleiben die YAML-Dateien (`memory_store.rs`); jedes Backend hält
//! nur einen Index, der sich daraus neu aufbauen lässt.

use crate::auth::hex;
use crate::memory_store::Memory;
use sha1::{Digest, Sha1};

/// Treffer; `score` größer = besser und nur innerhalb eines Backends vergleichbar.
pub struct Hit {
    pub id: String,
    pub score: f64,
}

/// Fingerabdruck der durchsuchbaren Felder; erkennt Änderungen auch, wenn jemand die YAML-Datei von Hand ändert.
pub fn memory_hash(m: &Memory) -> String {
    hex(&Sha1::digest(format!("{}\0{}\0{}", m.title, m.content, m.tags.join(","))))
}

/// Reciprocal Rank Fusion: mischt mehrere Ranglisten zu einer. Ein Eintrag bekommt je Liste `1 / (60 + Rang)`
/// (Rang ab 1) und die Summe über alle Listen. Es zählt nur die Reihenfolge, nicht der Wert der
/// Einzelbewertungen – deshalb lassen sich BM25 und Kosinus-Ähnlichkeit direkt mischen.
pub fn reciprocal_rank_fusion(lists: Vec<Vec<Hit>>) -> Vec<Hit> {
    let mut out: Vec<Hit> = vec![];
    for list in lists {
        for (rank, hit) in list.into_iter().enumerate() {
            let score = 1.0 / (61.0 + rank as f64);
            match out.iter_mut().find(|h| h.id == hit.id) {
                Some(h) => h.score += score,
                None => out.push(Hit { id: hit.id, score }),
            }
        }
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mischt_ranglisten() {
        let l = |ids: &[&str]| ids.iter().map(|i| Hit { id: i.to_string(), score: 0.0 }).collect::<Vec<_>>();
        let r = reciprocal_rank_fusion(vec![l(&["a", "b", "c"]), l(&["b", "d"])]);
        assert_eq!(r.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), ["b", "a", "d", "c"]);
    }
}
