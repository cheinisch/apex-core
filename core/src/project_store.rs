//! Projekte: Vorhaben mit verknüpften Aufgaben aus dem Aufgabenplaner. Mischform für Geschwindigkeit:
//!  - SQLite (Tabellen `projects` und `project_tasks`): Name, Status, Zeitstempel und Verknüpfungen.
//!    Die Liste braucht damit keine Dateizugriffe.
//!  - YAML (`data/projects/<ID>.yml`): die lange Beschreibung, nur im Detail gelesen.
//!
//! Der Fortschritt (erledigt/gesamt) kommt aus dem Planer und wird nicht gespeichert.

use crate::db;
use crate::files::{projects_dir, write_atomic};
use crate::util::*;
use rusqlite::{params, Row};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

const PROJECT_STATUSES: [&str; 3] = ["aktiv", "pausiert", "abgeschlossen"];
pub const NAME_MAX: usize = 120;
const DESC_MAX: usize = 2000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub status: String,
    pub task_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn file_of(id: &str) -> PathBuf {
    projects_dir().join(format!("{id}.yml"))
}

/// Beschreibung: fehlt sie, leer; kein Text = `None`.
pub fn clean_description(v: &Value) -> Option<String> {
    match v {
        Value::Null => Some(String::new()),
        Value::String(s) => Some(cut(s.trim(), DESC_MAX).into()),
        _ => None,
    }
}
pub fn clean_status(v: &Value) -> Option<String> {
    v.as_str().filter(|s| PROJECT_STATUSES.contains(s)).map(String::from)
}

const COLUMNS: &str = "SELECT id, name, status, created_at, updated_at FROM projects";

fn from_row(r: &Row) -> rusqlite::Result<Project> {
    Ok(Project { id: r.get(0)?, name: r.get(1)?, status: r.get(2)?, task_ids: vec![], created_at: r.get(3)?, updated_at: r.get(4)? })
}

/// Alle Projekte, neueste zuerst. Liest nur SQLite, keine Dateien.
pub fn list_projects() -> Res<Vec<Project>> {
    let mut list = db::rows(&format!("{COLUMNS} ORDER BY created_at DESC"), [], from_row)?;
    let links: Vec<(String, String)> =
        db::rows("SELECT project_id, task_id FROM project_tasks ORDER BY added_at", [], |r| Ok((r.get(0)?, r.get(1)?)))?;
    for (project, task) in links {
        if let Some(p) = list.iter_mut().find(|p| p.id == project) {
            p.task_ids.push(task);
        }
    }
    Ok(list)
}

/// Beschreibung aus der YAML-Datei; leer, wenn sie fehlt oder nicht lesbar ist.
pub fn description(id: &str) -> String {
    let read = || -> Option<String> {
        let v: serde_yaml_ng::Value = serde_yaml_ng::from_str(&fs::read_to_string(file_of(id)).ok()?).ok()?;
        v.get("description")?.as_str().map(String::from)
    };
    if is_safe_id(id) {
        read().unwrap_or_default()
    } else {
        String::new()
    }
}

fn write_description(id: &str, text: &str) -> Res<()> {
    let yml = serde_yaml_ng::to_string(&json!({ "id": id, "description": text })).map_err(|e| Fail(e.to_string()))?;
    write_atomic(&file_of(id), &yml)
}

pub fn get_project(id: &str) -> Res<Option<Project>> {
    let Some(mut p) = db::row(&format!("{COLUMNS} WHERE id = ?"), [id], from_row)? else { return Ok(None) };
    p.task_ids = db::rows("SELECT task_id FROM project_tasks WHERE project_id = ? ORDER BY added_at", [id], |r| r.get(0))?;
    Ok(Some(p))
}

pub fn create_project(name: &str, text: &str, status: &str) -> Res<Project> {
    let (id, now) = (uuid(), now_iso());
    write_description(&id, text)?;
    db::run("INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)", params![id, name, status, now])?;
    get_project(&id)?.ok_or(Fail("Projekt nicht gefunden".into()))
}

#[derive(Default)]
pub struct ProjectPatch {
    pub name: Option<String>,
    pub status: Option<String>,
    pub description: Option<String>,
}

pub fn update_project(id: &str, p: ProjectPatch) -> Res<Option<Project>> {
    let n = db::run(
        "UPDATE projects SET name = COALESCE(?, name), status = COALESCE(?, status), updated_at = ? WHERE id = ?",
        params![p.name, p.status, now_iso(), id],
    )?;
    if n == 0 {
        return Ok(None);
    }
    if let Some(d) = p.description {
        write_description(id, &d)?;
    }
    get_project(id)
}

pub fn delete_project(id: &str) -> Res<bool> {
    if !is_safe_id(id) {
        return Ok(false);
    }
    let removed = db::transaction(|| {
        db::run("DELETE FROM project_tasks WHERE project_id = ?", [id])?;
        db::run("DELETE FROM projects WHERE id = ?", [id])
    })?;
    if file_of(id).exists() {
        fs::remove_file(file_of(id))?;
    }
    Ok(removed > 0)
}

fn touch(id: &str) -> Res<()> {
    db::run("UPDATE projects SET updated_at = ? WHERE id = ?", params![now_iso(), id])?;
    Ok(())
}

/// Verknüpft eine Planer-Aufgabe mit dem Projekt. Die Aufgabe selbst bleibt im Planer.
pub fn link_task(project: &str, task: &str) -> Res<()> {
    db::run("INSERT OR IGNORE INTO project_tasks (project_id, task_id, added_at) VALUES (?, ?, ?)", params![project, task, now_iso()])?;
    touch(project)
}
pub fn unlink_task(project: &str, task: &str) -> Res<()> {
    db::run("DELETE FROM project_tasks WHERE project_id = ? AND task_id = ?", params![project, task])?;
    touch(project)
}

/// Verknüpfte Aufgaben, die es im Planer noch gibt.
pub fn linked<'a>(p: &Project, tasks: &'a HashMap<String, Value>) -> Vec<&'a Value> {
    p.task_ids.iter().filter_map(|id| tasks.get(id)).collect()
}

/// Fortschritt aus den Planer-Aufgaben: erledigt und gesamt.
pub fn progress_of(p: &Project, tasks: &HashMap<String, Value>) -> (usize, usize) {
    let found = linked(p, tasks);
    (found.iter().filter(|t| t["done"] == json!(true)).count(), found.len())
}
