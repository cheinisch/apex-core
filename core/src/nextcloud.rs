//! Nextcloud-Konfiguration im Core: Zugangsdaten (Adresse, Benutzer, App-Passwort) liegen in einer eigenen
//! Zeile `nextcloud` der Tabelle `settings`; `GET /settings` liefert sie nicht aus.
//! Die eigentliche Arbeit (Termine und Aufgaben über CalDAV, Notizen über die Notes-API) erledigt der Python-Dienst `tools/`
//! (app/caldav_client.py, app/notes_client.py, Agent in app/calendar_agent.py). Der Core reicht die Zugangsdaten nur durch.

use crate::http::{secs, tools_call};
use crate::util::*;
use crate::{db, re};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const NOT_CONNECTED: &str = "Nextcloud ist nicht verbunden";
const MAX_ACCESS_ENTRIES: usize = 200;

/// Freigabe eines Kalenders bzw. einer Aufgabenliste: lesen und/oder schreiben. Ohne Eintrag ist nichts erlaubt.
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Perm {
    pub read: bool,
    pub write: bool,
}

/// Freigaben je Kalender-Kennung (DAV-Pfad); `events` = Kalender, `tasks` = Aufgabenlisten.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Access {
    events: BTreeMap<String, Perm>,
    tasks: BTreeMap<String, Perm>,
}
impl Access {
    fn of(&mut self, kind: &str) -> &mut BTreeMap<String, Perm> {
        if kind == "events" {
            &mut self.events
        } else {
            &mut self.tasks
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct NextcloudConfig {
    pub url: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub access: Access,
}

pub fn nextcloud_config() -> Option<NextcloudConfig> {
    let mut v: Value = serde_json::from_str(&db::setting("nextcloud").ok()??).ok()?;
    // Unlesbare Freigaben heißen: nichts freigegeben. Die Zugangsdaten bleiben gültig.
    if serde_json::from_value::<Access>(v["access"].clone()).is_err() {
        v["access"] = json!({});
    }
    let mut c: NextcloudConfig = serde_json::from_value(v).ok()?;
    for kind in ["events", "tasks"] {
        c.access.of(kind).retain(|_, p| p.read || p.write);
    }
    (!c.url.is_empty() && !c.username.is_empty() && !c.password.is_empty()).then_some(c)
}

fn write_config(cfg: &NextcloudConfig) -> Res<()> {
    db::set_setting("nextcloud", &serde_json::to_string(cfg)?)
}

/// Speichert die Zugangsdaten; bestehende Freigaben bleiben erhalten, wenn Adresse und Benutzer gleich sind.
pub fn save(url: &str, username: &str, password: &str) -> Res<()> {
    let access = nextcloud_config().filter(|o| o.url == url && o.username == username).map(|o| o.access).unwrap_or_default();
    write_config(&NextcloudConfig { url: url.into(), username: username.into(), password: password.into(), access })
}

/// Setzt die Freigabe eines Kalenders; beides aus entfernt den Eintrag.
pub fn set_access(kind: &str, id: &str, perm: Perm) -> Res<()> {
    let Some(mut cfg) = nextcloud_config() else { return fail(NOT_CONNECTED) };
    let list = cfg.access.of(kind);
    if !perm.read && !perm.write {
        list.remove(id);
    } else if !list.contains_key(id) && list.len() >= MAX_ACCESS_ENTRIES {
        return fail("Zu viele freigegebene Kalender");
    } else {
        list.insert(id.into(), perm);
    }
    write_config(&cfg)
}

pub fn check_input(url: &str, username: &str, password: &str) -> Res<()> {
    if !re!(r"^https?://\S+$").is_match(url) {
        return fail("Adresse muss mit http:// oder https:// beginnen");
    }
    if username.is_empty() {
        return fail("Benutzername fehlt");
    }
    if password.trim().is_empty() {
        return fail("App-Passwort fehlt");
    }
    Ok(())
}

async fn call(path: &str, body: Value) -> Res<Value> {
    tools_call(path, &body, secs(30)).await
}

/// Alle Kalender und Aufgabenlisten des Kontos, jeweils mit der gespeicherten Freigabe.
pub async fn list_calendars(mut cfg: NextcloudConfig) -> Res<Value> {
    let mut r = call("/caldav/calendars", json!(cfg)).await?;
    let mut out = json!({});
    for kind in ["events", "tasks"] {
        let mut list = r[kind].take();
        for c in list.as_array_mut().into_iter().flatten() {
            let perm = c["id"].as_str().and_then(|id| cfg.access.of(kind).get(id).copied()).unwrap_or_default();
            c["read"] = json!(perm.read);
            c["write"] = json!(perm.write);
        }
        out[kind] = if list.is_array() { list } else { json!([]) };
    }
    Ok(out)
}

/// Prüft die Zugangsdaten am Nextcloud-Server; gibt die Kalendernamen zurück.
pub async fn verify(url: &str, username: &str, password: &str) -> Res<Value> {
    Ok(call("/caldav/verify", json!({ "url": url, "username": username, "password": password })).await?["calendars"].take())
}

/// Termine im Zeitraum aus allen zum Lesen freigegebenen Kalendern. `start`/`end` ohne Versatz gelten in `tz`.
pub async fn list_events(cfg: &NextcloudConfig, start: &str, end: &str, tz: &str) -> Res<Value> {
    Ok(call("/caldav/events", json!({ "cfg": cfg, "tz": tz, "start": start, "end": end })).await?["events"].take())
}

/// Offene Aufgaben aus allen zum Lesen freigegebenen Aufgabenlisten (nach Fälligkeit, ohne Termin zuletzt); mit `list`
/// nur aus dieser Liste, sonst ohne die Listen in `exclude`.
pub async fn list_tasks(cfg: &NextcloudConfig, tz: &str, list: Option<&str>, exclude: Vec<String>) -> Res<Value> {
    let mut body = json!({ "cfg": cfg, "tz": tz, "include_done": false });
    if let Some(l) = list {
        body["list_id"] = json!(l);
    } else if !exclude.is_empty() {
        body["exclude_ids"] = json!(exclude);
    }
    Ok(call("/caldav/tasks", body).await?["tasks"].take())
}

/// Markiert eine Nextcloud-Aufgabe als erledigt (nur in Listen mit Schreibfreigabe).
pub async fn complete_task(cfg: &NextcloudConfig, uid: &str, tz: &str) -> Res<()> {
    call("/caldav/tasks/complete", json!({ "cfg": cfg, "tz": tz, "uid": uid })).await.map(|_| ())
}

/// Löscht eine Nextcloud-Aufgabe (nur in Listen mit Schreibfreigabe).
pub async fn delete_task(cfg: &NextcloudConfig, uid: &str) -> Res<()> {
    call("/caldav/tasks/delete", json!({ "cfg": cfg, "tz": "UTC", "uid": uid })).await.map(|_| ())
}
