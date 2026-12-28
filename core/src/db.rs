//! Eine einzelne SQLite-Datei als Gedächtnis des Apex-Core (Schema in `schema.sql`).
//!
//! Warum SQLite für ein Agentic OS:
//! - eine Datei, die sich mitsichern, kopieren und inspizieren lässt (kein eigener DB-Server nötig)
//! - strukturierte Abfragen (SQL), statt Agenten eigene Formate schreiben zu lassen
//! - genug Durchsatz für einen einzelnen Haushalt/Homelab, WAL erlaubt parallele Leser
//! - Volltextindex (FTS5) und Embeddings für die Gedächtnissuche liegen in derselben Datei

use crate::util::{fail, now_iso, Res};
use parking_lot::{ReentrantMutex, ReentrantMutexGuard};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::path::Path;
use std::sync::OnceLock;

static DB: OnceLock<ReentrantMutex<Connection>> = OnceLock::new();

/// Zugriff auf die Verbindung. Die Sperre ist nicht `Send`, kann also nie über ein `await` gehalten werden.
pub fn db() -> ReentrantMutexGuard<'static, Connection> {
    DB.get().expect("Datenbank ist geöffnet").lock()
}

pub fn open() -> Res<()> {
    let path = std::env::var("APEX_DB_PATH").unwrap_or_else(|_| "./data/apex.db".into());
    if let Some(dir) = Path::new(&path).parent() {
        std::fs::create_dir_all(dir)?;
    }
    let c = Connection::open(&path)?;
    prepare(&c)?;
    if DB.set(ReentrantMutex::new(c)).is_err() {
        return fail("Datenbank ist schon geöffnet");
    }
    Ok(())
}

fn prepare(c: &Connection) -> Res<()> {
    c.pragma_update(None, "journal_mode", "WAL")?;
    c.pragma_update(None, "foreign_keys", "ON")?;
    c.execute_batch(include_str!("schema.sql"))?;
    // Chats können einem Projekt zugeordnet sein (siehe project_store.rs).
    add_column(c, "conversations", "project_id", "TEXT")?;
    // Meldungen merken sich ihr Gespräch, damit ein Klick dorthin führt.
    add_column(c, "notifications", "conversation_id", "TEXT")?;
    // Neben festen Texten gibt es geplante Aufträge.
    add_column(c, "scheduled_messages", "kind", "TEXT NOT NULL DEFAULT 'text'")?;
    // Ablauf (Bausteine und Verbindungen) als JSON-Spalte.
    add_column(c, "tasks", "flow", r#"TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}'"#)
}

/// Migration: Spalte ergänzen, wenn sie in einer älteren Datenbank fehlt.
fn add_column(c: &Connection, table: &str, column: &str, spec: &str) -> Res<()> {
    let known: bool = c.query_row("SELECT EXISTS (SELECT 1 FROM pragma_table_info(?) WHERE name = ?)", params![table, column], |r| r.get(0))?;
    if !known {
        c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} {spec}"))?;
    }
    Ok(())
}

/// Alle Zeilen einer Abfrage.
pub fn rows<T>(sql: &str, args: impl rusqlite::Params, map: impl FnMut(&Row) -> rusqlite::Result<T>) -> Res<Vec<T>> {
    let c = db();
    let mut st = c.prepare_cached(sql)?;
    let out = st.query_map(args, map)?.collect::<Result<Vec<_>, _>>()?;
    Ok(out)
}

/// Erste Zeile einer Abfrage, falls vorhanden.
pub fn row<T>(sql: &str, args: impl rusqlite::Params, map: impl FnOnce(&Row) -> rusqlite::Result<T>) -> Res<Option<T>> {
    let c = db();
    let mut st = c.prepare_cached(sql)?;
    let out = st.query_row(args, map).optional()?;
    Ok(out)
}

/// Führt eine Anweisung aus; Anzahl der geänderten Zeilen.
pub fn run(sql: &str, args: impl rusqlite::Params) -> Res<usize> {
    Ok(db().prepare_cached(sql)?.execute(args)?)
}

/// Mehrere Anweisungen ganz oder gar nicht.
pub fn transaction<T>(work: impl FnOnce() -> Res<T>) -> Res<T> {
    let c = db();
    let tx = c.unchecked_transaction()?;
    let out = work()?;
    tx.commit()?;
    Ok(out)
}

/// Inhalt einer Zeile der Tabelle `settings` (`app`, `auth`, `mail`, …).
pub fn setting(id: &str) -> Res<Option<String>> {
    row("SELECT data FROM settings WHERE id = ?", [id], |r| r.get(0))
}
pub fn set_setting(id: &str, data: &str) -> Res<()> {
    run(
        "INSERT INTO settings (id, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?2, updated_at = ?3",
        params![id, data, now_iso()],
    )?;
    Ok(())
}
pub fn clear_setting(id: &str) -> Res<()> {
    run("DELETE FROM settings WHERE id = ?", [id])?;
    Ok(())
}
