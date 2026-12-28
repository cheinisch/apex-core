//! Preis-Agent. Läuft im Tools-Dienst (`tools/app/price_agent.py`): sucht Preise im Web und liest sie von den
//! Produktseiten. Die beobachteten Artikel liegen im Core; er gibt pro Anfrage eine Momentaufnahme mit (Artikel samt
//! den letzten Verlaufspunkten). Der Agent liest nur und liefert Änderungen als Vorschläge (`actions`) zurück. Der Core
//! prüft sie und führt sie aus. Gelöscht wird nichts, pausieren geht.

use super::specialists::base_body;
use super::tool_reply;
use crate::agent_status::begin_run;
use crate::http::{secs, tools_post_long};
use crate::price_store::*;
use crate::price_watch::start_watching;
use crate::search::add_search_params;
use crate::util::*;
use serde_json::{json, Value};

const MAX_ACTIONS: usize = 5;
const SNAPSHOT_HISTORY: f64 = 30.0;

fn snapshot() -> Res<Vec<Value>> {
    list_items()?
        .iter()
        .map(|i| {
            let mut v = json!(i);
            v["history"] = history(&i.id, SNAPSHOT_HISTORY)?.iter().map(|p| json!({ "at": p["at"], "price": p["price"] })).collect();
            Ok(v)
        })
        .collect()
}

async fn watch(a: &Value) -> Res<String> {
    let Some(url) = clean_url(a["url"].as_str()) else { return fail("Adresse ungültig") };
    let Some(price) = clean_price(&a["price"]) else { return fail("Preis ungültig") };
    let name = clean_name(&a["name"], NAME_MAX);
    let offer = Offer {
        shop: a["shop"].as_str().map(|s| cut(s, 200).into()),
        name: name.clone(),
        price,
        currency: a["currency"].as_str().filter(|c| !c.is_empty()).map_or("EUR", |c| cut(c, 8)).into(),
        available: a["available"].as_bool(),
    };
    let (item, events) = start_watching(&url, name, clean_price(&a["targetPrice"]), clean_interval(a["intervalMinutes"].as_f64()), offer).await?;
    let goal = item.target_price.map(|t| format!(", Ziel {t}")).unwrap_or_default();
    let reached = if events.iter().any(|e| e.kind == "target") { " – Zielpreis schon erreicht" } else { "" };
    Ok(format!("„{}“ wird beobachtet (aktuell {price} {}{goal}, alle {} min){reached}", item.name, item.currency, item.interval_minutes))
}

fn update(a: &Value) -> Res<String> {
    let Some(item) = get_item(a["itemId"].as_str().unwrap_or(""))? else { return fail("Artikel nicht gefunden") };
    let mut patch = ItemPatch { active: a["active"].as_bool(), ..Default::default() };
    if !a["targetPrice"].is_null() {
        patch.target_price = Some(Some(clean_price(&a["targetPrice"]).ok_or(Fail("Zielpreis ungültig".into()))?));
    }
    if a.get("intervalMinutes").is_some() {
        patch.interval_minutes = Some(clean_interval(a["intervalMinutes"].as_f64()));
    }
    update_item(&item.id, patch)?;
    Ok(format!("„{}“ geändert", item.name))
}

async fn work(question: &str) -> Res<Value> {
    let mut body = base_body("price", question)?;
    body.insert("items".into(), json!(snapshot()?));
    add_search_params(&mut body);
    let out = tools_post_long("/agents/price", &Value::Object(body), secs(600)).await?;
    let mut actions = vec![];
    for a in out["actions"].as_array().into_iter().flatten().take(MAX_ACTIONS) {
        let (kind, r) = match a["type"].as_str() {
            Some("watch") => ("watch", watch(a).await),
            Some("update") => ("update", update(a)),
            _ => ("watch", fail("unbekannte Aktion")),
        };
        actions.push(json!({ "type": kind, "ok": r.is_ok(), "detail": r.unwrap_or_else(|e| e.0) }));
    }
    Ok(json!({ "answer": out["answer"], "model": out["model"], "actions": actions }))
}

/// `{answer, model, actions}`
pub async fn run_price_agent(question: &str) -> Res<Value> {
    let run = begin_run("price", question);
    run.end(work(question).await)
}

/// Chat-Werkzeug `ask_price_agent`.
pub async fn run_price_tool(args: &Value) -> String {
    let question = arg(args, "question");
    if question.is_empty() {
        return tool_reply(fail("keine Frage angegeben"));
    }
    tool_reply(run_price_agent(&question).await)
}
