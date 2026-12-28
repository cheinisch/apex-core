//! Bedeutungssuche über Embeddings. Das Modell kommt aus `settings.embedModel` (ein Embedding-Modell in Ollama,
//! z. B. `nomic-embed-text`); ohne Eintrag ist das Backend aus. Es darf auf einem anderen Ollama laufen als das
//! Chat-Modell: `settings.embedUrl`, leer = die Adresse des Chat-Ollama. Vektoren liegen normiert als Float32-BLOB in
//! `memory_vectors`, die Ähnlichkeit (Skalarprodukt) wird im Speicher gerechnet. Das ist für ein persönliches
//! Gedächtnis mit einigen tausend Einträgen schnell genug und braucht keine native Erweiterung
//! (`sqlite-vec` ließe sich später hinter dieselbe Schnittstelle setzen).

use super::backend::{memory_hash, Hit};
use crate::http::{body_json, secs, HTTP};
use crate::memory_store::Memory;
use crate::util::*;
use crate::{db, ollama, settings_store};
use parking_lot::Mutex;
use rusqlite::params;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering::Relaxed};
use std::sync::Arc;

/// Darunter gilt ein Eintrag nicht als Treffer.
const MIN_SIMILARITY: f64 = 0.25;
const BATCH: usize = 16;

/// Geladene Vektoren eines Modells.
struct Cache {
    model: String,
    entries: Vec<(String, Vec<f32>)>,
}
static CACHE: Mutex<Option<Arc<Cache>>> = Mutex::new(None);
static SYNCING: AtomicBool = AtomicBool::new(false);
static LAST_WARN: AtomicI64 = AtomicI64::new(0);

pub fn model_name() -> String {
    text(&settings_store::read(), "embedModel")
}
/// Adresse des Ollama für Embeddings: eigene Einstellung, sonst das Chat-Ollama.
pub fn embed_base() -> String {
    let own = text(&settings_store::read(), "embedUrl");
    if own.is_empty() {
        ollama::url()
    } else {
        own.trim_end_matches('/').to_string()
    }
}
pub fn available() -> bool {
    !model_name().is_empty() && !embed_base().is_empty()
}

fn text_of(m: &Memory) -> String {
    cut(&format!("{}\n{}", m.title, m.content), 2000).to_string()
}

fn normalize(mut v: Vec<f32>) -> Res<Vec<f32>> {
    let norm = v.iter().map(|x| f64::from(*x) * f64::from(*x)).sum::<f64>().sqrt();
    if norm == 0.0 {
        return fail("leerer Vektor");
    }
    v.iter_mut().for_each(|x| *x = (f64::from(*x) / norm) as f32);
    Ok(v)
}

pub async fn embed(model: &str, inputs: &[String], timeout_s: u64) -> Res<Vec<Vec<f32>>> {
    let r =
        HTTP.post(format!("{}/api/embed", embed_base())).json(&json!({ "model": model, "input": inputs })).timeout(secs(timeout_s)).send().await?;
    if !r.status().is_success() {
        return fail(format!("Ollama antwortet mit {}", r.status().as_u16()));
    }
    let v = body_json(r).await?;
    let list: Vec<Vec<f32>> = serde_json::from_value(v["embeddings"].clone()).unwrap_or_default();
    if list.len() != inputs.len() {
        return fail("unerwartete Antwort von /api/embed");
    }
    list.into_iter().map(normalize).collect()
}

fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}
fn from_blob(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect()
}

/// Nicht bei jeder Anfrage dieselbe Meldung.
fn warn(e: &Fail) {
    if now_ms() - LAST_WARN.load(Relaxed) >= 60_000 {
        LAST_WARN.store(now_ms(), Relaxed);
        eprintln!("Gedächtnissuche (Embeddings): {e}");
    }
}

fn upsert(m: &Memory, model: &str, v: &[f32]) -> Res<()> {
    db::run(
        "INSERT INTO memory_vectors (id, model, hash, dim, vec) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET model = ?2, hash = ?3, dim = ?4, vec = ?5",
        params![m.id, model, memory_hash(m), v.len() as i64, to_blob(v)],
    )?;
    Ok(())
}

/// Rechnet die Vektoren für diese Einträge und legt sie ab.
async fn embed_and_store(batch: &[Memory], timeout_s: u64) -> Res<()> {
    let model = model_name();
    let vecs = embed(&model, &batch.iter().map(text_of).collect::<Vec<_>>(), timeout_s).await?;
    db::transaction(|| batch.iter().zip(&vecs).try_for_each(|(m, v)| upsert(m, &model, v)))?;
    *CACHE.lock() = None;
    Ok(())
}

pub async fn store(m: Memory) {
    if let Err(e) = embed_and_store(&[m], 30).await {
        warn(&e);
    }
}

pub fn delete(id: &str) -> Res<()> {
    db::run("DELETE FROM memory_vectors WHERE id = ?", [id])?;
    *CACHE.lock() = None;
    Ok(())
}

fn load(model: &str) -> Res<Arc<Cache>> {
    let mut cache = CACHE.lock();
    if let Some(c) = cache.as_ref().filter(|c| c.model == model) {
        return Ok(c.clone());
    }
    let entries = db::rows("SELECT id, vec FROM memory_vectors WHERE model = ?", [model], |r| Ok((r.get(0)?, from_blob(&r.get::<_, Vec<u8>>(1)?))))?;
    Ok(cache.insert(Arc::new(Cache { model: model.into(), entries })).clone())
}

pub async fn retrieve(query: &str, limit: usize) -> Vec<Hit> {
    let model = model_name();
    let search = async {
        let cache = load(&model)?;
        if cache.entries.is_empty() {
            return Ok(vec![]);
        }
        let q = embed(&model, &[cut(query, 2000).to_string()], 5).await?.remove(0);
        let mut hits: Vec<Hit> = cache
            .entries
            .iter()
            .filter(|(_, v)| v.len() == q.len())
            .map(|(id, v)| Hit { id: id.clone(), score: q.iter().zip(v).map(|(a, b)| f64::from(*a) * f64::from(*b)).sum() })
            .filter(|h| h.score >= MIN_SIMILARITY)
            .collect();
        hits.sort_by(|a, b| b.score.total_cmp(&a.score));
        hits.truncate(limit);
        Ok::<_, Fail>(hits)
    };
    search.await.unwrap_or_else(|e| {
        warn(&e);
        vec![]
    })
}

/// Fehlende oder veraltete Vektoren im Hintergrund nachziehen; die Suche wartet nicht darauf.
pub fn sync(all: &[Memory]) -> Res<()> {
    let model = model_name();
    let keep: HashSet<&str> = all.iter().map(|m| m.id.as_str()).collect();
    let known: HashMap<String, (String, String)> =
        db::rows("SELECT id, model, hash FROM memory_vectors", [], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?.into_iter().collect();
    let orphans: Vec<&String> = known.keys().filter(|id| !keep.contains(id.as_str())).collect();
    if !orphans.is_empty() {
        db::transaction(|| orphans.iter().try_for_each(|id| delete(id)))?;
    }
    let todo: Vec<Memory> = all.iter().filter(|m| known.get(&m.id) != Some(&(model.clone(), memory_hash(m)))).cloned().collect();
    if todo.is_empty() || SYNCING.swap(true, Relaxed) {
        return Ok(());
    }
    tokio::spawn(async move {
        for batch in todo.chunks(BATCH) {
            if let Err(e) = embed_and_store(batch, 60).await {
                warn(&e);
                break;
            }
        }
        SYNCING.store(false, Relaxed);
    });
    Ok(())
}
