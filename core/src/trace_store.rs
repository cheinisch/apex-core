//! Spuren der Agentenläufe: eine Zeile je Lauf (append-only), geschrieben von `begin_run()` in agent_status.rs.
//! Daraus entsteht `GET /activity` („Was geschah“) und eine Datengrundlage, um zu sehen, welcher Agent
//! mit welchem Modell wie oft scheitert. Es bleiben die letzten `KEEP` Zeilen.

use crate::db;
use crate::util::{cut, iso, Res};
use rusqlite::params;

const KEEP: i64 = 2000;

pub struct Trace {
    pub id: i64,
    pub agent: String,
    pub task: String,
    pub model: Option<String>,
    pub started_at: String,
    pub duration_ms: i64,
    pub ok: bool,
    pub error: Option<String>,
}

pub fn record_trace(agent: &str, task: &str, model: Option<&str>, started: i64, duration_ms: i64, error: Option<&str>) -> Res<()> {
    db::run(
        "INSERT INTO traces (agent, task, model, started_at, duration_ms, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params![agent, cut(task, 300), model, iso(started), duration_ms.max(0), error.is_none(), error.map(|e| cut(e, 300))],
    )?;
    db::run("DELETE FROM traces WHERE id <= (SELECT MAX(id) FROM traces) - ?", [KEEP])?;
    Ok(())
}

/// Neueste zuerst; optional nur ein Agent.
pub fn list_traces(limit: f64, agent: Option<&str>) -> Res<Vec<Trace>> {
    db::rows(
        "SELECT id, agent, task, model, started_at, duration_ms, ok, error FROM traces WHERE ?1 IS NULL OR agent = ?1 ORDER BY id DESC LIMIT ?2",
        params![agent, limit.trunc().clamp(1.0, 200.0) as i64],
        |r| {
            Ok(Trace {
                id: r.get(0)?,
                agent: r.get(1)?,
                task: r.get(2)?,
                model: r.get(3)?,
                started_at: r.get(4)?,
                duration_ms: r.get(5)?,
                ok: r.get(6)?,
                error: r.get(7)?,
            })
        },
    )
}
