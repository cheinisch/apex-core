//! Agenda der Übersicht: heutige Termine und offene Aufgaben aus den freigegebenen Nextcloud-Kalendern und -Listen.

use super::Params;
use crate::nextcloud::{complete_task, delete_task, list_events, list_tasks, nextcloud_config, NextcloudConfig};
use crate::settings_store;
use crate::timezone::{app_timezone, app_tz, day_iso};
use crate::util::*;
use axum::extract::Path;
use axum::routing::{delete, get, post};
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new().route("/agenda", get(agenda)).route("/agenda/tasks/{uid}/complete", post(complete)).route("/agenda/tasks/{uid}", delete(remove))
}

/// `{configured, events, tasks, eventsError?, tasksError?}`. Termine und Aufgaben werden getrennt gelesen: scheitert eines
/// (z. B. keine Freigabe zum Lesen), steht der Grund im jeweiligen `…Error`, das andere kommt trotzdem.
/// Mit `?list=<Listen-Kennung>` kommen die Aufgaben nur aus dieser Liste, sonst ohne die in den Einstellungen
/// ausgeblendeten (`agendaHidden`).
async fn agenda(q: Params) -> Api {
    let Some(cfg) = nextcloud_config() else { return ok(json!({ "configured": false, "events": [], "tasks": [] })) };
    let (tz, name) = (app_tz(), app_timezone());
    let list = q.get("list").map(|l| l.trim()).filter(|l| !l.is_empty());
    let (start, end) = (format!("{}T00:00:00", day_iso(tz, 0)), format!("{}T00:00:00", day_iso(tz, 1)));
    let hidden = strings(&settings_store::read()["agendaHidden"]);
    let (events, tasks) = tokio::join!(list_events(&cfg, &start, &end, &name), list_tasks(&cfg, &name, list, hidden));

    let mut out = json!({ "configured": true, "events": [], "tasks": [] });
    for (key, result) in [("events", events), ("tasks", tasks)] {
        match result {
            Ok(v) => out[key] = v,
            Err(e) => out[format!("{key}Error")] = json!(e.0),
        }
    }
    ok(out)
}

fn connected() -> Result<NextcloudConfig, ApiError> {
    nextcloud_config().ok_or_else(|| bad(400, "Nextcloud ist nicht verbunden."))
}

/// Aufgabe erledigen (nur Listen mit Schreibfreigabe); 502 mit Grund bei Fehler.
async fn complete(Path(uid): Path<String>) -> Api {
    complete_task(&connected()?, &uid, &app_timezone()).await.or_status(502)?;
    no_content()
}

/// Aufgabe löschen (nur Listen mit Schreibfreigabe); 502 mit Grund bei Fehler.
async fn remove(Path(uid): Path<String>) -> Api {
    delete_task(&connected()?, &uid).await.or_status(502)?;
    no_content()
}
