//! Gerade laufende Aufgaben (Briefing, geplante Aufträge) für die Anzeige im Dashboard. Nur im Speicher: Ein Neustart
//! des Cores bricht die Läufe ohnehin ab.

use crate::util::{cut, now_iso, uuid};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::future::Future;

static RUNS: Mutex<Vec<(String, Value)>> = Mutex::new(vec![]);

struct Entry(String);
impl Drop for Entry {
    fn drop(&mut self) {
        RUNS.lock().retain(|r| r.0 != self.0);
    }
}

pub async fn track_task<T>(title: &str, work: impl Future<Output = T>) -> T {
    let id = uuid();
    RUNS.lock().push((id.clone(), json!({ "id": id, "title": cut(title, 200), "startedAt": now_iso() })));
    let _entry = Entry(id);
    work.await
}

pub fn running_tasks() -> Vec<Value> {
    RUNS.lock().iter().map(|r| r.1.clone()).collect()
}
