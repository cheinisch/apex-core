//! Aufgabenplaner: Die Aufgaben selbst (YAML-Dateien, Prüfung der Abläufe, Sortierung) führt der
//! Python-Dienst `tools/` unter /planner aus. Dieser Router reicht nur durch und übersetzt Fehler.

use crate::db;
use crate::http::{body_json, secs, HTTP, TOOLS_URL};
use crate::task_runs::running_tasks;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, patch};
use axum::Router;
use reqwest::Method;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/tasks/running", get(|| async { ok(running_tasks()) }))
        .route(
            "/tasks",
            get(|| async { pass(Method::GET, "/tasks", None).await })
                .post(|JsonBody(b): JsonBody| async move { pass(Method::POST, "/tasks", Some(b)).await }),
        )
        .route("/tasks/{id}", patch(change).delete(remove))
}

async fn forward(method: Method, path: &str, body: Option<Value>) -> Res<(u16, Value)> {
    let mut req = HTTP.request(method, format!("{}/planner{path}", *TOOLS_URL)).timeout(secs(15));
    if let Some(b) = body {
        req = req.json(&b);
    }
    let r = req.send().await?;
    let status = r.status().as_u16();
    Ok((status, if status == 204 { Value::Null } else { body_json(r).await.unwrap_or_else(|_| json!({})) }))
}

async fn pass(method: Method, path: &str, body: Option<Value>) -> Api {
    match forward(method, path, body).await {
        Err(_) => Err(bad(502, "Aufgaben-Dienst (tools) nicht erreichbar")),
        Ok((204, _)) => no_content(),
        Ok((s, v)) if s >= 400 => Err(bad(s, v["detail"].as_str().map_or_else(|| format!("Fehler {s}"), String::from))),
        Ok((s, v)) => Ok(reply(s, &v)),
    }
}

async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    pass(Method::PATCH, &format!("/tasks/{}", enc(&id)), Some(b)).await
}
async fn remove(Path(id): Path<String>) -> Api {
    pass(Method::DELETE, &format!("/tasks/{}", enc(&id)), None).await
}

/// Einmaliger Import: Aufgaben aus der früheren SQLite-Tabelle an den Planer übergeben, danach die Zeile
/// entfernen. Schlägt ein Eintrag fehl (z. B. tools nicht erreichbar), bleibt er stehen und wird beim nächsten Start versucht.
pub async fn import_legacy() -> Res<()> {
    let rows: Vec<(String, Value)> = db::rows("SELECT id, title, due, done, flow, created_at, updated_at FROM tasks", [], |r| {
        let id: String = r.get(0)?;
        let flow: Value = serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or(Value::Null);
        let task = json!({
            "id": id, "title": r.get::<_, String>(1)?, "due": r.get::<_, Option<String>>(2)?, "done": r.get::<_, bool>(3)?,
            "flow": flow, "createdAt": r.get::<_, String>(5)?, "updatedAt": r.get::<_, String>(6)?,
        });
        Ok((id, task))
    })?;
    let count = rows.len();
    for (id, task) in rows {
        let (status, _) = forward(Method::POST, "/tasks/import", Some(task)).await?;
        if status >= 400 {
            return fail(format!("Import von {id} abgelehnt ({status})"));
        }
        db::run("DELETE FROM tasks WHERE id = ?", [&id])?;
    }
    if count > 0 {
        println!("{count} Aufgabe(n) aus der Datenbank an den Planer übergeben.");
    }
    Ok(())
}
