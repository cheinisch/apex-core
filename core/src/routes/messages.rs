//! Unterhaltungen und ihre Nachrichten.

use crate::db;
use crate::project_store::get_project;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, patch};
use axum::Router;
use rusqlite::{params, Row};
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/conversations", get(list).post(create))
        .route("/conversations/{id}", patch(change).delete(remove))
        .route("/conversations/{id}/messages", get(messages).post(add_message))
}

fn conversation(id: &str, title: &str, created_at: &str, project: Option<&str>) -> Value {
    json!({ "id": id, "title": title, "createdAt": created_at, "projectId": project })
}

async fn create(JsonBody(b): JsonBody) -> Api {
    let title = b["title"].as_str().unwrap_or("");
    let project = b["projectId"].as_str().filter(|p| !p.is_empty());
    if let Some(p) = project {
        if get_project(p)?.is_none() {
            return Err(bad(400, "Projekt nicht gefunden"));
        }
    }
    let (id, now) = (uuid(), now_iso());
    db::run("INSERT INTO conversations (id, title, created_at, project_id) VALUES (?, ?, ?, ?)", params![id, title, now, project])?;
    created(conversation(&id, title, &now, project))
}

/// Die letzten 100 Unterhaltungen; leere (ohne Nachricht) werden nicht gelistet.
async fn list() -> Api {
    let list = db::rows(
        "SELECT id, title, created_at, project_id FROM conversations c
         WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
         ORDER BY created_at DESC LIMIT 100",
        [],
        |r| {
            Ok(
                json!({ "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "createdAt": r.get::<_, String>(2)?, "projectId": r.get::<_, Option<String>>(3)? }),
            )
        },
    )?;
    ok(list)
}

/// Titel ändern oder einem Projekt zuordnen (`projectId: null` löst die Zuordnung).
async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    let found = db::row("SELECT title, created_at, project_id FROM conversations WHERE id = ?", [&id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?))
    })?;
    let Some((mut title, at, mut project)) = found else { return Err(bad(404, "Unterhaltung nicht gefunden")) };
    if b.get("title").is_none() && b.get("projectId").is_none() {
        return Err(bad(400, "title oder projectId ist erforderlich"));
    }
    if b.get("title").is_some() {
        title = clean_name(&b["title"], 120).ok_or_else(|| bad(400, "title ist erforderlich"))?;
    }
    match b.get("projectId") {
        None => {}
        Some(Value::Null) => project = None,
        Some(Value::String(p)) if get_project(p)?.is_some() => project = Some(p.clone()),
        Some(_) => return Err(bad(400, "Projekt nicht gefunden")),
    }
    db::run("UPDATE conversations SET title = ?, project_id = ? WHERE id = ?", params![title, project, id])?;
    ok(conversation(&id, &title, &at, project.as_deref()))
}

/// Unterhaltung löschen (Nachrichten hängen per ON DELETE CASCADE daran).
async fn remove(Path(id): Path<String>) -> Api {
    if db::run("DELETE FROM conversations WHERE id = ?", [&id])? == 0 {
        return Err(bad(404, "Unterhaltung nicht gefunden"));
    }
    no_content()
}

fn message(id: &str, conversation: &str, role: &str, content: &str, model: Option<String>, at: &str) -> Value {
    let mut m = obj(json!({ "id": id, "conversationId": conversation, "role": role, "content": content }));
    set_opt(&mut m, "model", model);
    m.insert("createdAt".into(), json!(at));
    Value::Object(m)
}
fn from_row(r: &Row) -> rusqlite::Result<Value> {
    let col = |i: usize| r.get::<_, String>(i);
    Ok(message(&col(0)?, &col(1)?, &col(2)?, &col(3)?, r.get(4)?, &col(5)?))
}

/// Die letzten 500 Nachrichten in zeitlicher Reihenfolge.
async fn messages(Path(id): Path<String>) -> Api {
    let list = db::rows(
        "SELECT id, conversation_id, role, content, model, created_at
         FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 500) ORDER BY created_at ASC",
        [&id],
        from_row,
    )?;
    ok(list)
}

async fn add_message(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    if db::row("SELECT 1 FROM conversations WHERE id = ?", [&id], |_| Ok(()))?.is_none() {
        return Err(bad(404, "Unterhaltung nicht gefunden"));
    }
    let role = b["role"].as_str().filter(|r| ["system", "user", "assistant", "error"].contains(r));
    let content = b["content"].as_str().filter(|c| !c.trim().is_empty());
    let (Some(role), Some(content)) = (role, content) else { return Err(bad(400, "role und content sind erforderlich")) };
    let (mid, now, model) = (uuid(), now_iso(), b["model"].as_str());
    db::run(
        "INSERT INTO messages (id, conversation_id, role, content, model, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        params![mid, id, role, content, model, now],
    )?;
    created(message(&mid, &id, role, content, model.map(String::from), &now))
}
