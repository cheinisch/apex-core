//! Projekte: Verwaltung in SQLite und YAML (siehe project_store.rs), Fortschritt aus dem Planer.

use crate::planner_client::planner_map;
use crate::project_store::*;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router {
    Router::new()
        .route("/projects", get(list).post(create))
        .route("/projects/{id}", get(show).patch(change).delete(remove))
        .route("/projects/{id}/tasks/{task}", post(link).delete(unlink))
}

type Tasks = HashMap<String, Value>;

/// Aufgaben aus dem Planer; 502, wenn der Tools-Dienst nicht antwortet.
async fn tasks() -> Result<Tasks, ApiError> {
    planner_map().await.map_err(|e| bad(502, format!("Aufgaben-Dienst nicht erreichbar: {e}")))
}

fn with_progress(p: &Project, tasks: &Tasks) -> Value {
    let (done, total) = progress_of(p, tasks);
    let mut v = json!(p);
    v["progress"] = json!({ "done": done, "total": total });
    v
}
fn detail(p: &Project, tasks: &Tasks) -> Value {
    let mut v = with_progress(p, tasks);
    v["description"] = json!(description(&p.id));
    v["tasks"] = json!(linked(p, tasks));
    v
}
fn project(id: &str) -> Result<Project, ApiError> {
    get_project(id)?.ok_or_else(|| bad(404, "Projekt nicht gefunden"))
}

fn name_of(b: &Value) -> Result<String, ApiError> {
    clean_name(&b["name"], NAME_MAX).ok_or_else(|| bad(400, "Name fehlt"))
}
fn description_of(b: &Value) -> Result<String, ApiError> {
    clean_description(&b["description"]).ok_or_else(|| bad(400, "Beschreibung muss Text sein"))
}
fn status_of(b: &Value) -> Result<String, ApiError> {
    clean_status(&b["status"]).ok_or_else(|| bad(400, "Status ungültig (aktiv, pausiert oder abgeschlossen)"))
}

async fn list() -> Api {
    let tasks = tasks().await?;
    ok(list_projects()?.iter().map(|p| with_progress(p, &tasks)).collect::<Vec<_>>())
}

async fn create(JsonBody(b): JsonBody) -> Api {
    let (name, text) = (name_of(&b)?, description_of(&b)?);
    let status = if b.get("status").is_none() { "aktiv".into() } else { status_of(&b)? };
    let p = create_project(&name, &text, &status)?;
    created(detail(&p, &tasks().await?))
}

async fn show(Path(id): Path<String>) -> Api {
    let p = project(&id)?;
    ok(detail(&p, &tasks().await?))
}

async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    let mut patch = ProjectPatch::default();
    if b.get("name").is_some() {
        patch.name = Some(name_of(&b)?);
    }
    if b.get("description").is_some() {
        patch.description = Some(description_of(&b)?);
    }
    if b.get("status").is_some() {
        patch.status = Some(status_of(&b)?);
    }
    let p = update_project(&id, patch)?.ok_or_else(|| bad(404, "Projekt nicht gefunden"))?;
    ok(detail(&p, &tasks().await?))
}

async fn remove(Path(id): Path<String>) -> Api {
    if !delete_project(&id)? {
        return Err(bad(404, "Projekt nicht gefunden"));
    }
    no_content()
}

/// Verknüpft eine bestehende Planer-Aufgabe. Die Aufgabe bleibt im Planer.
async fn link(Path((id, task)): Path<(String, String)>) -> Api {
    project(&id)?;
    let tasks = tasks().await?;
    if !tasks.contains_key(&task) {
        return Err(bad(404, "Aufgabe nicht gefunden"));
    }
    link_task(&id, &task)?;
    ok(detail(&project(&id)?, &tasks))
}

async fn unlink(Path((id, task)): Path<(String, String)>) -> Api {
    project(&id)?;
    unlink_task(&id, &task)?;
    ok(detail(&project(&id)?, &tasks().await?))
}
