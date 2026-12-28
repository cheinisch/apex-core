//! Kleiner Client für den Aufgabenplaner im Python-Dienst (`/planner/*`).

use crate::http::{body_json, secs, HTTP, TOOLS_URL};
use crate::util::{fail, Res};
use serde_json::{json, Value};
use std::collections::HashMap;

/// Alle Planer-Aufgaben. Fehler, wenn der Tools-Dienst nicht antwortet.
pub async fn planner_tasks() -> Res<Vec<Value>> {
    let r = HTTP.get(format!("{}/planner/tasks", *TOOLS_URL)).timeout(secs(10)).send().await?;
    if !r.status().is_success() {
        return fail(format!("Aufgaben-Dienst antwortet mit {}", r.status().as_u16()));
    }
    Ok(body_json(r).await?.as_array().cloned().unwrap_or_default())
}

/// Planer-Aufgaben nach Kennung.
pub async fn planner_map() -> Res<HashMap<String, Value>> {
    Ok(planner_tasks().await?.into_iter().filter_map(|t| Some((t["id"].as_str()?.to_string(), t))).collect())
}

/// Legt eine Aufgabe im Planer an; die Herkunft `agent` setzt der Core fest.
pub async fn add_planner_task(title: &str, due: Option<&str>) -> Res<Value> {
    let body = json!({ "title": title, "due": due, "source": "agent" });
    let r = HTTP.post(format!("{}/planner/tasks", *TOOLS_URL)).json(&body).timeout(secs(10)).send().await?;
    if !r.status().is_success() {
        return fail(format!("Aufgabe konnte nicht angelegt werden ({})", r.status().as_u16()));
    }
    body_json(r).await
}
