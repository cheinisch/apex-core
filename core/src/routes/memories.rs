//! Erinnerungen (Wissen-Ansicht): Liste mit Suche, anlegen, ändern, löschen; dazu die Prüfung der Embedding-Verbindung.

use super::Params;
use crate::db;
use crate::memory::search::search_memories;
use crate::memory::vector::{embed, embed_base, model_name};
use crate::memory_store::{self, Memory};
use crate::project_store::get_project;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, patch, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/memories", get(list).post(create))
        .route("/memories/embedding/test", post(test_embedding))
        .route("/memories/{id}", patch(change).delete(remove))
}

/// Einmaliger Import: Erinnerungen aus der früheren SQLite-Tabelle in YAML-Dateien übernehmen,
/// danach die Zeile entfernen. Ist eine Datei bereits vorhanden, gilt die Datei.
pub fn import_legacy() -> Res<()> {
    let rows = db::rows("SELECT id, title, content, tags, source, created_at, updated_at FROM memories", [], |r| {
        Ok(Memory {
            id: r.get(0)?,
            title: r.get(1)?,
            content: r.get(2)?,
            tags: strings(&serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or(Value::Null)),
            source: r.get(4)?,
            created_at: r.get(5)?,
            updated_at: r.get(6)?,
            project_id: None,
        })
    })?;
    for m in &rows {
        if memory_store::get(&m.id).is_none() {
            memory_store::write(m)?;
        }
        db::run("DELETE FROM memories WHERE id = ?", [&m.id])?;
    }
    if !rows.is_empty() {
        println!("{} Erinnerung(en) aus der Datenbank nach data/memory übernommen.", rows.len());
    }
    Ok(())
}

/// Gedächtnissuche für den MCP-Server (`routes/mcp.rs`).
pub async fn search_memories_for_mcp(query: &str, all: &[memory_store::Memory], limit: usize) -> Result<Value, String> {
    let hits = search_memories(query, all, limit, |_| true).await.map_err(|_| "Suche fehlgeschlagen".to_string())?;
    Ok(serde_json::json!(hits.into_iter().take(limit).collect::<Vec<_>>()))
}

/// Liste, neueste zuerst. Mit `?q=` zuerst die besten Treffer der Gedächtnissuche (Volltext, mit Embedding-Modell
/// zusätzlich nach Bedeutung), danach Einträge, die den Suchtext nur als Teilstring enthalten.
async fn list(q: Params) -> Api {
    let query = q.get("q").map_or("", |q| q.trim());
    let mut all = memory_store::list();
    if !query.is_empty() {
        let mut hits = search_memories(query, &all, 200, |_| true).await?;
        let needle = query.to_lowercase();
        all.retain(|m| {
            !hits.iter().any(|h| h.id == m.id) && (m.title.to_lowercase().contains(&needle) || m.content.to_lowercase().contains(&needle))
        });
        hits.append(&mut all);
        all = hits;
    }
    all.truncate(200);
    ok(all)
}

/// Embedding-Verbindung prüfen (Modell und Adresse aus den Einstellungen): `{ok, model, dim}`;
/// 400 ohne Modell oder Adresse, 502 wenn der Ollama nicht antwortet oder das Modell fehlt.
async fn test_embedding() -> Api {
    let model = model_name();
    if model.is_empty() {
        return Err(bad(400, "Kein Embedding-Modell gewählt"));
    }
    if embed_base().is_empty() {
        return Err(bad(400, "Keine Ollama-Adresse für Embeddings"));
    }
    let v = embed(&model, &["Test".into()], 15).await.or_status(502)?;
    ok(json!({ "ok": true, "model": model, "dim": v[0].len() }))
}

/// Projekt aus der Anfrage; 400, wenn es keins mit dieser Kennung gibt.
fn project(b: &Value) -> Result<Option<String>, ApiError> {
    match &b["projectId"] {
        Value::Null => Ok(None),
        Value::String(id) if get_project(id)?.is_some() => Ok(Some(id.clone())),
        _ => Err(bad(400, "Projekt nicht gefunden")),
    }
}

async fn create(JsonBody(b): JsonBody) -> Api {
    let (title, content) = (text(&b, "title"), text(&b, "content"));
    if title.is_empty() || content.is_empty() {
        return Err(bad(400, "title und content sind erforderlich"));
    }
    let now = now_iso();
    let m = Memory {
        id: uuid(),
        title,
        content,
        tags: strings(&b["tags"]),
        source: "manual".into(),
        created_at: now.clone(),
        updated_at: now,
        project_id: project(&b)?,
    };
    memory_store::write(&m)?;
    created(m)
}

async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    let Some(mut m) = memory_store::get(&id) else { return Err(bad(404, "Erinnerung nicht gefunden")) };
    if b.get("projectId").is_some() {
        m.project_id = project(&b)?;
    }
    for (key, field) in [("title", &mut m.title), ("content", &mut m.content)] {
        let new = text(&b, key);
        if !new.is_empty() {
            *field = new;
        }
    }
    if b["tags"].is_array() {
        m.tags = strings(&b["tags"]);
    }
    m.updated_at = now_iso();
    memory_store::write(&m)?;
    ok(m)
}

async fn remove(Path(id): Path<String>) -> Api {
    if !memory_store::remove(&id)? {
        return Err(bad(404, "Erinnerung nicht gefunden"));
    }
    no_content()
}
