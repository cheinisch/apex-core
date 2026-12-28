//! Beobachtete Artikel, Preissuche und der Preis-Agent.

use super::Params;
use crate::agents::price::run_price_agent;
use crate::http::{secs, tools_post_long};
use crate::price_store::*;
use crate::price_watch::{check_item, fetch_offer, start_watching, DUPLICATE};
use crate::search::add_search_params;
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/prices", get(|| async { ok(list_items()?) }).post(watch))
        .route("/prices/search", get(search))
        .route("/prices/{id}", get(detail).patch(change).delete(remove))
        .route("/prices/{id}/check", post(check))
        .route("/agents/price", post(agent))
}

fn item(id: &str) -> Result<PriceItem, ApiError> {
    get_item(id)?.ok_or_else(|| bad(404, "Artikel nicht gefunden"))
}

/// Angebote suchen (Websuche + Preis je Trefferseite), ohne Modell und ohne zu speichern: `?q=`.
async fn search(q: Params) -> Api {
    let query = q.get("q").map_or("", |q| q.trim());
    if len(query) < 2 {
        return Err(bad(400, "Suchbegriff fehlt"));
    }
    let mut body = obj(json!({ "query": cut(query, 200) }));
    add_search_params(&mut body);
    ok(tools_post_long("/price/search", &Value::Object(body), secs(300)).await.or_status(502)?)
}

/// Artikel mit Verlauf (`?limit=`, Standard 200, höchstens 1000; älteste zuerst).
async fn detail(Path(id): Path<String>, q: Params) -> Api {
    let mut v = json!(item(&id)?);
    let limit = q.get("limit").and_then(|l| number_of(l)).filter(|l| *l != 0.0).unwrap_or(200.0);
    v["history"] = json!(history(&id, limit)?);
    ok(v)
}

/// Zielpreis aus der Anfrage; leer oder `null` = keiner.
fn target(b: &Value) -> Result<Option<f64>, ApiError> {
    match &b["targetPrice"] {
        Value::Null => Ok(None),
        v => clean_price(v).map(Some).ok_or_else(|| bad(400, "Zielpreis muss größer als 0 sein")),
    }
}
/// Prüfintervall in Minuten, falls angegeben.
fn interval(b: &Value) -> Result<Option<i64>, ApiError> {
    match b.get("intervalHours") {
        None => Ok(None),
        Some(v) => match v.as_f64().filter(|h| *h > 0.0) {
            Some(h) => Ok(Some(clean_interval(Some(h * 60.0)))),
            None => Err(bad(400, "intervalHours muss eine positive Zahl sein")),
        },
    }
}

/// Artikel direkt beobachten, ohne Modell: `{url, name?, targetPrice?, intervalHours?}`. Liest den Preis sofort und legt
/// den Artikel mit erstem Verlaufspunkt an. 400 bei ungültigen Feldern, 409 bei Duplikat, 502 ohne auswertbaren Preis.
async fn watch(JsonBody(b): JsonBody) -> Api {
    let Some(url) = clean_url(b["url"].as_str()) else { return Err(bad(400, "Adresse fehlt oder ist ungültig (http/https)")) };
    let target = if b["targetPrice"] == json!("") { None } else { target(&b)? };
    let minutes = interval(&b)?.unwrap_or_else(|| clean_interval(None));
    let offer = fetch_offer(&url).await.or_status(502)?;
    let (item, _) = start_watching(&url, clean_name(&b["name"], NAME_MAX), target, minutes, offer)
        .await
        .map_err(|e| bad(if e.0 == DUPLICATE { 409 } else { 400 }, e.0))?;
    created(item)
}

/// `{name?, targetPrice? (Zahl oder null), intervalHours?, active?}` → Artikel.
async fn change(Path(id): Path<String>, JsonBody(b): JsonBody) -> Api {
    item(&id)?;
    let mut patch = ItemPatch::default();
    if b.get("name").is_some() {
        patch.name = Some(clean_name(&b["name"], NAME_MAX).ok_or_else(|| bad(400, "Name ungültig"))?);
    }
    if b.get("targetPrice").is_some() {
        patch.target_price = Some(target(&b)?);
    }
    patch.interval_minutes = interval(&b)?;
    if b.get("active").is_some() {
        patch.active = Some(b["active"].as_bool().ok_or_else(|| bad(400, "active muss true oder false sein"))?);
    }
    ok(update_item(&id, patch)?)
}

/// Artikel jetzt prüfen → `{item, price, previousPrice, events}`; 502, wenn der Preis nicht gelesen werden konnte.
async fn check(Path(id): Path<String>) -> Api {
    let r = check_item(item(&id)?).await?;
    match r.outcome {
        Ok((price, previous, events)) => ok(json!({ "item": r.item, "price": num(price), "previousPrice": previous.map(num), "events": events })),
        Err(e) => Err(ApiError(502, json!({ "error": e.0, "item": r.item }))),
    }
}

/// Artikel samt Verlauf löschen (nur hier, nie durch den Agenten).
async fn remove(Path(id): Path<String>) -> Api {
    if !delete_item(&id)? {
        return Err(bad(404, "Artikel nicht gefunden"));
    }
    no_content()
}

/// Preis-Agent: `{question}` → `{answer, model, actions}` (`actions`: vorgeschlagen vom Agenten, ausgeführt vom Core).
async fn agent(JsonBody(b): JsonBody) -> Api {
    let question = text(&b, "question");
    if len(&question) < 2 {
        return Err(bad(400, "Frage fehlt"));
    }
    ok(run_price_agent(cut(&question, 2000)).await.or_status(502)?)
}
