//! Laufstatus der Agenten im Core. Jeder Lauf meldet sich beim Start an (`begin_run`) und beim Ende ab.
//! Daraus entstehen `running` (gerade ein Lauf), `error` (letzter Lauf fehlgeschlagen) oder `idle`.
//! Der Laufstatus liegt nur im Speicher: nach einem Neustart des Cores beginnt die Anzeige neu, wie die laufenden Jobs.
//! Jeder beendete Lauf wird zusätzlich als Spur in SQLite festgehalten (trace_store.rs, `GET /activity`).

use crate::ollama::settings_model;
use crate::settings_store;
use crate::trace_store::record_trace;
use crate::util::*;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// Kennung, Anzeigename, Aufgabe.
const DEFS: &[(&str, &str, &str)] = &[
    ("orchestrator", "Orchestrator", "Beantwortet Fragen im Chat und nutzt Werkzeuge"),
    ("supervisor", "Supervisor", "Startet Agenten und Datenquellen selbstständig für ein Ziel (z. B. Morning Briefing) und fasst die Ergebnisse zusammen"),
    ("ops", "OPS", "Projektmanager: Stand, überfällige und stockende Projekte, legt auf Wunsch Aufgaben an und ändert den Status"),
    ("comm", "Comm", "Kommunikation: verwaltet und nutzt die Kanäle Telegram, Web-Oberfläche und App"),
    ("price", "Preise", "Sucht Preise im Web und beobachtet Artikel samt Preisverlauf, meldet Zielpreise"),
    ("research", "Recherche", "Websuche, Zusammenfassung mit Quellen"),
    ("code", "Programmierer", "Schreibt Code zu einer Aufgabe, ohne ihn auszuführen"),
    ("weather", "Wetter", "Wetter: aktuelle Lage und Vorhersage für einen Ort"),
    ("astro", "Astronomie & Weltraum", "Himmel, Weltraum und Tierkreis: Nordlicht, Mond (Phasen, Entfernung, Abstand zu Planeten und Sternen), Planeten, Meteore, Raketenstarts, Planetenstände, Aspekte, Mondzeichen"),
    ("warnings", "Warnungen", "DWD-Wetterwarnungen und Bevölkerungsschutz (MoWaS/NINA)"),
    ("stocks", "Aktien", "Aktienkurse (Stooq)"),
    ("news", "Nachrichten", "Meldungen aus RSS- und Atom-Feeds"),
    ("calendar", "Termine, Aufgaben & Notizen", "Nextcloud-Termine, -Aufgaben und -Notizen abrufen, anlegen, ergänzen und erledigen"),
    ("route", "Routen", "Strecke und Fahrzeit mit dem Auto zwischen zwei Orten (OSRM)"),
    ("memory", "Gedächtnis", "Prüft Gespräche auf Wichtiges und speichert es in der Wissen-Ansicht"),
];

/// Anzeigename eines Agenten (für die Aktivitätsliste); unbekannte IDs bleiben unverändert.
pub fn agent_name(id: &str) -> &str {
    DEFS.iter().find(|d| d.0 == id).map_or(id, |d| d.1)
}

struct Active {
    count: u32,
    task: String,
    since: i64,
}
static RUNNING: Mutex<BTreeMap<&'static str, Active>> = Mutex::new(BTreeMap::new());
static LAST: Mutex<BTreeMap<&'static str, Value>> = Mutex::new(BTreeMap::new());

/// Ein angemeldeter Lauf. Wird er ohne `finish` verworfen (Absturz), gilt er als abgebrochen.
pub struct Run {
    id: &'static str,
    task: String,
    started: i64,
    open: bool,
}

pub fn begin_run(id: &'static str, task: &str) -> Run {
    let started = now_ms();
    let mut r = RUNNING.lock();
    let a = r.entry(id).or_insert(Active { count: 0, task: String::new(), since: started });
    a.count += 1;
    a.task = task.into();
    Run { id, task: task.into(), started, open: true }
}

impl Run {
    /// Meldet den Lauf ab; ein Fehlertext markiert ihn als fehlgeschlagen.
    pub fn finish(mut self, error: Option<&str>) {
        self.close(error);
    }

    /// Meldet den Lauf mit dem Ergebnis ab und gibt es zurück.
    pub fn end<T>(self, result: Res<T>) -> Res<T> {
        self.finish(result.as_ref().err().map(|e| e.0.as_str()));
        result
    }

    fn close(&mut self, error: Option<&str>) {
        if !std::mem::take(&mut self.open) {
            return;
        }
        let error = error.filter(|e| !e.is_empty());
        let model = Some(agent_model(self.id)).filter(|m| !m.is_empty());
        if let Err(e) = record_trace(self.id, &self.task, model.as_deref(), self.started, now_ms() - self.started, error) {
            eprintln!("Spur nicht gespeichert: {e}"); // Die Spur darf nie einen Lauf stören.
        }
        let mut r = RUNNING.lock();
        if let Some(a) = r.get_mut(self.id) {
            a.count -= 1;
            if a.count == 0 {
                r.remove(self.id);
            }
        }
        let mut last = json!({ "at": now_iso(), "task": self.task, "ok": error.is_none() });
        if let Some(e) = error {
            last["error"] = json!(e);
        }
        LAST.lock().insert(self.id, last);
    }
}
impl Drop for Run {
    fn drop(&mut self) {
        self.close(Some("abgebrochen"));
    }
}

/// Modell eines Agenten. Hintergrund-Agenten können ein eigenes Modell haben (`agentModels` in den
/// Einstellungen); ohne Eintrag gilt das Chat-Modell. Der Orchestrator nutzt immer das Chat-Modell.
pub fn agent_model(id: &str) -> String {
    let own = if id == "orchestrator" { String::new() } else { text(&settings_store::read()["agentModels"], id) };
    if own.is_empty() {
        settings_model()
    } else {
        own
    }
}

pub fn list_agents() -> Vec<Value> {
    let (running, last) = (RUNNING.lock(), LAST.lock());
    DEFS.iter()
        .map(|(id, name, role)| {
            let last_run = last.get(id).cloned().unwrap_or(Value::Null);
            let active = running.get(id);
            let status = match active {
                Some(_) => "running",
                None if last_run["ok"] == json!(false) => "error",
                None => "idle",
            };
            let mut a = json!({ "id": id, "name": name, "role": role, "status": status, "model": agent_model(id), "lastRun": last_run });
            if let Some(r) = active {
                a["task"] = json!(r.task);
                a["startedAt"] = json!(iso(r.since));
            }
            a
        })
        .collect()
}
