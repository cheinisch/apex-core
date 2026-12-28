//! OPS, der Projektmanager-Agent. Läuft im Tools-Dienst (`tools/app/ops_agent.py`). Die Projekte liegen im Core; er gibt
//! pro Anfrage eine Momentaufnahme mit (Projekte samt ihren Planer-Aufgaben). Der Agent liest nur und liefert Änderungen
//! als Vorschläge (`actions`) zurück. Der Core prüft sie und führt sie aus. Gelöscht wird nichts.

use super::specialists::base_body;
use super::tool_reply;
use crate::agent_status::begin_run;
use crate::http::{secs, tools_post_long};
use crate::planner_client::{add_planner_task, planner_map};
use crate::project_store::*;
use crate::util::*;
use serde_json::{json, Value};

const MAX_PROJECTS: usize = 50;
const MAX_ACTIONS: usize = 5;

/// Projekte mit Beschreibung und ihren Planer-Aufgaben, neueste zuerst. Fehler, wenn der Planer nicht antwortet.
pub async fn project_snapshot() -> Res<Vec<Value>> {
    let tasks = planner_map().await?;
    let projects = list_projects()?;
    Ok(projects
        .iter()
        .take(MAX_PROJECTS)
        .map(|p| {
            let linked: Vec<Value> = linked(p, &tasks)
                .into_iter()
                .take(100)
                .map(|t| {
                    let updated = t["updatedAt"].as_str().filter(|u| !u.is_empty());
                    json!({ "id": t["id"], "title": cut(t["title"].as_str().unwrap_or(""), 400), "due": t["due"], "done": t["done"], "updatedAt": updated })
                })
                .collect();
            json!({ "id": p.id, "name": p.name, "status": p.status, "description": description(&p.id), "updatedAt": p.updated_at, "tasks": linked })
        })
        .collect())
}

/// Prüft einen Vorschlag und führt ihn aus; gibt die Bestätigung zurück.
async fn execute(a: &Value) -> Res<String> {
    let Some(project) = get_project(a["projectId"].as_str().unwrap_or(""))? else { return fail("Projekt nicht gefunden") };
    match a["type"].as_str() {
        Some("add_task") => {
            let Some(title) = clean_name(&a["title"], NAME_MAX) else { return fail("Titel fehlt") };
            if project.status == "abgeschlossen" {
                return fail("Projekt ist abgeschlossen");
            }
            let due = a["due"].as_str().filter(|d| parse_date(d).is_some());
            let task = add_planner_task(&title, due).await?;
            link_task(&project.id, task["id"].as_str().ok_or(Fail("Aufgabe ohne Kennung".into()))?)?;
            let when = due.map(|d| format!(" (fällig {d})")).unwrap_or_default();
            Ok(format!("Aufgabe „{title}“ in „{}“ angelegt{when}", project.name))
        }
        Some("set_status") => {
            let Some(status) = clean_status(&a["status"]) else { return fail("Status ungültig") };
            update_project(&project.id, ProjectPatch { status: Some(status.clone()), ..Default::default() })?;
            Ok(format!("Status von „{}“ ist jetzt {status}", project.name))
        }
        _ => fail("unbekannte Aktion"),
    }
}

async fn work(question: &str) -> Res<Value> {
    let projects = project_snapshot().await?;
    let mut body = base_body("ops", question)?;
    body.insert("projects".into(), json!(projects));
    let out = tools_post_long("/agents/ops", &Value::Object(body), secs(600)).await?;
    let mut actions = vec![];
    // Fehlgeschlagenes wird gemeldet, bricht die übrigen nicht ab.
    for a in out["actions"].as_array().into_iter().flatten().take(MAX_ACTIONS) {
        let r = execute(a).await;
        let kind = if a["type"] == json!("set_status") { "set_status" } else { "add_task" };
        actions.push(json!({ "type": kind, "ok": r.is_ok(), "detail": r.unwrap_or_else(|e| e.0) }));
    }
    Ok(json!({ "answer": out["answer"], "model": out["model"], "actions": actions }))
}

/// `{answer, model, actions}`
pub async fn run_ops_agent(question: &str) -> Res<Value> {
    let run = begin_run("ops", question);
    run.end(work(question).await)
}

/// Chat-Werkzeug `ask_ops_agent`.
pub async fn run_ops_tool(args: &Value) -> String {
    let question = arg(args, "question");
    if question.is_empty() {
        return tool_reply(fail("keine Frage angegeben"));
    }
    tool_reply(run_ops_agent(&question).await)
}
