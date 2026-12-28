//! Nachrichten-Feeds (RSS/Atom) für den News-Agenten: eine Zeile je Feed in `news_feeds`, gepflegt unter
//! Einstellungen → Nachrichten. Gelesen werden die Feeds im Tools-Dienst (`tools/app/news.py`); der Core gibt die
//! aktiven Feeds pro Anfrage mit (`news_feeds`), dort wird nichts gespeichert.
//!
//! Beim allerersten Start werden zwei Vorgaben angelegt (einmalig, danach ist die Liste ganz die des Nutzers; wer
//! alles löscht, hat keine Feeds mehr).

use crate::db;
use crate::util::*;
use rusqlite::{params, Row};
use serde::Serialize;
use serde_json::{json, Value};

pub const NAME_MAX: usize = 200;
const MAX_FEEDS: usize = 50;
pub const DUPLICATE: &str = "Dieser Feed ist schon eingerichtet";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewsFeed {
    pub id: String,
    pub name: String,
    pub url: String,
    pub active: bool,
    pub created_at: String,
}

fn from_row(r: &Row) -> rusqlite::Result<NewsFeed> {
    Ok(NewsFeed { id: r.get("id")?, name: r.get("name")?, url: r.get("url")?, active: r.get("active")?, created_at: r.get("created_at")? })
}

pub fn list() -> Res<Vec<NewsFeed>> {
    db::rows("SELECT * FROM news_feeds ORDER BY name COLLATE NOCASE, created_at", [], from_row)
}
pub fn get(id: &str) -> Res<Option<NewsFeed>> {
    db::row("SELECT * FROM news_feeds WHERE id = ?", [id], from_row)
}
pub fn find_by_url(url: &str) -> Res<Option<NewsFeed>> {
    db::row("SELECT * FROM news_feeds WHERE url = ?", [url], from_row)
}

/// Aktive Feeds in der Form, die der Tools-Dienst erwartet.
pub fn active_feeds() -> Res<Vec<Value>> {
    Ok(list()?.into_iter().filter(|f| f.active).map(|f| json!({ "name": f.name, "url": f.url })).collect())
}

pub fn create(name: &str, url: &str) -> Res<NewsFeed> {
    if list()?.len() >= MAX_FEEDS {
        return fail(format!("Höchstens {MAX_FEEDS} Feeds"));
    }
    if find_by_url(url)?.is_some() {
        return fail(DUPLICATE);
    }
    let f = NewsFeed { id: uuid(), name: name.into(), url: url.into(), active: true, created_at: now_iso() };
    db::run("INSERT INTO news_feeds (id, name, url, created_at) VALUES (?, ?, ?, ?)", params![f.id, f.name, f.url, f.created_at])?;
    Ok(f)
}

pub fn update(f: &NewsFeed) -> Res<()> {
    if find_by_url(&f.url)?.is_some_and(|o| o.id != f.id) {
        return fail(DUPLICATE);
    }
    db::run("UPDATE news_feeds SET name = ?, url = ?, active = ? WHERE id = ?", params![f.name, f.url, f.active, f.id])?;
    Ok(())
}

pub fn delete(id: &str) -> Res<bool> {
    Ok(db::run("DELETE FROM news_feeds WHERE id = ?", [id])? > 0)
}

/// Legt beim allerersten Start die Vorgaben an; merkt sich das in `settings` (id `newsSeeded`), damit gelöschte nicht wiederkehren.
pub fn seed_defaults() -> Res<()> {
    if db::setting("newsSeeded")?.is_some() {
        return Ok(());
    }
    if list()?.is_empty() {
        create("Tagesschau", "https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml")?;
        create("heise online", "https://www.heise.de/rss/heise-atom.xml")?;
    }
    db::set_setting("newsSeeded", "{}")
}
