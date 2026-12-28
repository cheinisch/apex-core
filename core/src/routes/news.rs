//! Nachrichten-Feeds verwalten; Meldungen und Artikel ohne Modell lesen.

use super::Params;
use crate::http::tools_post;
use crate::news_store::*;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, patch};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/news/feeds", get(|| async { ok(list()?) }).post(add))
        .route("/news/feeds/{id}", patch(change).delete(remove))
        .route("/news", get(news))
        .route("/news/article", get(article))
}

/// Prüft eine Feed-Adresse im Tools-Dienst (öffentliches Ziel, gültiges RSS/Atom, mindestens eine Meldung).
async fn check_feed(url: &str) -> Result<Value, ApiError> {
    tools_post("/news/check", &json!({ "url": url })).await.or_status(502)
}

/// Feed hinzufügen: `{url, name?}` → `NewsFeed`, 201. Die Adresse wird vorher geprüft; ohne Namen gilt der Titel des Feeds.
/// 400 bei ungültiger Adresse, 409 bei Duplikat, 502 wenn die Adresse kein lesbarer Feed ist.
async fn add(JsonBody(b): JsonBody) -> Api {
    let Some(url) = clean_url(b["url"].as_str()) else { return Err(bad(400, "Adresse fehlt oder ist ungültig (http/https)")) };
    if find_by_url(&url)?.is_some() {
        return Err(bad(409, DUPLICATE));
    }
    let check = check_feed(&url).await?;
    let name = clean_name(&b["name"], NAME_MAX).or(clean_name(&check["title"], NAME_MAX)).unwrap_or(url.clone());
    created(create(&name, &url).map_err(|e| bad(if e.0 == DUPLICATE { 409 } else { 400 }, e.0))?)
}

/// Feed ändern: `{name?, url?, active?}` → `NewsFeed`. Eine neue Adresse wird wie beim Hinzufügen geprüft.
async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    let Some(mut feed) = get_feed(&id)? else { return Err(bad(404, "Feed nicht gefunden")) };
    if b.get("name").is_some() {
        feed.name = clean_name(&b["name"], NAME_MAX).ok_or_else(|| bad(400, "Name ungültig"))?;
    }
    if b.get("active").is_some() {
        feed.active = b["active"].as_bool().ok_or_else(|| bad(400, "active muss true oder false sein"))?;
    }
    if b.get("url").is_some() {
        let url = clean_url(b["url"].as_str()).ok_or_else(|| bad(400, "Adresse ungültig (http/https)"))?;
        if url != feed.url {
            if find_by_url(&url)?.is_some() {
                return Err(bad(409, DUPLICATE));
            }
            check_feed(&url).await?;
            feed.url = url;
        }
    }
    update(&feed).or_status(409)?;
    ok(feed)
}

fn get_feed(id: &str) -> Res<Option<NewsFeed>> {
    crate::news_store::get(id)
}

async fn remove(Path(id): Path<String>) -> Api {
    if !delete(&id)? {
        return Err(bad(404, "Feed nicht gefunden"));
    }
    no_content()
}

/// Aktuelle Meldungen der aktiven Feeds ohne Modell: `?query=&limit=` (Standard 8, höchstens 20) → `{items}`.
async fn news(q: Params) -> Api {
    let feeds = active_feeds()?;
    if feeds.is_empty() {
        return ok(json!({ "items": [] }));
    }
    let query = q.get("query").map_or("", |s| cut(s.trim(), 100));
    let limit = q.get("limit").and_then(|l| number_of(l)).map(f64::round).filter(|l| *l != 0.0).unwrap_or(8.0).clamp(1.0, 20.0);
    ok(tools_post("/news", &json!({ "feeds": feeds, "query": query, "limit": num(limit) })).await.or_status(502)?)
}

/// Artikel komplett öffnen, ohne Modell: `?url=` → `{url, title, byline, published, text, truncated, source}`.
/// Der Tools-Dienst ruft nur öffentliche Ziele ab. 400 ohne gültige Adresse, 502 wenn der Artikel nicht lesbar ist.
async fn article(q: Params) -> Api {
    let Some(url) = clean_url(q.get("url").map(String::as_str)) else { return Err(bad(400, "Adresse fehlt oder ist ungültig (http/https)")) };
    ok(tools_post("/news/article", &json!({ "url": url, "feeds": active_feeds()? })).await.or_status(502)?)
}
