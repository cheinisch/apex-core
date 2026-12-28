//! Preis-Beobachtung: Artikel (`price_items`) und ihr Verlauf (`price_history`) in SQLite. Jede Prüfung schreibt einen
//! Verlaufspunkt. Gelesen werden die Preise im Tools-Dienst (`GET /price`); hier wird nur gespeichert und verglichen.

use crate::db;
use crate::util::*;
use rusqlite::{params, Row};
use serde::Serialize;
use serde_json::{json, Value};

pub const NAME_MAX: usize = 200;
pub const MAX_ITEMS: usize = 100;
const MIN_INTERVAL_MINUTES: f64 = 15.0; // höflich gegenüber den Shops
const MAX_INTERVAL_MINUTES: f64 = 7.0 * 24.0 * 60.0;
pub const DEFAULT_INTERVAL_MINUTES: f64 = 360.0;

fn price<S: serde::Serializer>(v: &Option<f64>, s: S) -> Result<S::Ok, S::Error> {
    v.map(num).serialize(s)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceItem {
    pub id: String,
    pub name: String,
    pub url: String,
    pub shop: Option<String>,
    pub currency: String,
    #[serde(serialize_with = "price")]
    pub target_price: Option<f64>,
    pub interval_minutes: i64,
    pub active: bool,
    pub created_at: String,
    pub last_checked_at: Option<String>,
    #[serde(serialize_with = "price")]
    pub last_price: Option<f64>,
    pub last_error: Option<String>,
    #[serde(serialize_with = "price")]
    min_price: Option<f64>,
    #[serde(serialize_with = "price")]
    max_price: Option<f64>,
    data_points: i64,
}

/// Angebot einer Produktseite, wie es der Tools-Dienst liefert.
pub struct Offer {
    pub shop: Option<String>,
    pub name: Option<String>,
    pub price: f64,
    pub currency: String,
    pub available: Option<bool>,
}

/// `kind`: `drop` (billiger als beim letzten Mal) oder `target` (Zielpreis erreicht).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceEvent {
    pub kind: &'static str,
    #[serde(serialize_with = "price")]
    pub old_price: Option<f64>,
    #[serde(serialize_with = "price")]
    price: Option<f64>,
}

const SELECT: &str = "
  SELECT i.*,
    (SELECT MIN(price) FROM price_history h WHERE h.item_id = i.id) AS min_price,
    (SELECT MAX(price) FROM price_history h WHERE h.item_id = i.id) AS max_price,
    (SELECT COUNT(*)   FROM price_history h WHERE h.item_id = i.id) AS data_points
  FROM price_items i";

fn from_row(r: &Row) -> rusqlite::Result<PriceItem> {
    Ok(PriceItem {
        id: r.get("id")?,
        name: r.get("name")?,
        url: r.get("url")?,
        shop: r.get("shop")?,
        currency: r.get("currency")?,
        target_price: r.get("target_price")?,
        interval_minutes: r.get("interval_minutes")?,
        active: r.get("active")?,
        created_at: r.get("created_at")?,
        last_checked_at: r.get("last_checked_at")?,
        last_price: r.get("last_price")?,
        last_error: r.get("last_error")?,
        min_price: r.get("min_price")?,
        max_price: r.get("max_price")?,
        data_points: r.get("data_points")?,
    })
}

/// Preis über 0 (Zahl oder Text wie „12,99“).
pub fn clean_price(v: &Value) -> Option<f64> {
    let n = match v {
        Value::String(s) => number_of(&s.replacen(',', ".", 1)),
        v => v.as_f64(),
    };
    n.filter(|n| *n > 0.0 && *n < 1e9)
}
pub fn clean_interval(minutes: Option<f64>) -> i64 {
    minutes.unwrap_or(DEFAULT_INTERVAL_MINUTES).clamp(MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES).round() as i64
}

pub fn list_items() -> Res<Vec<PriceItem>> {
    db::rows(&format!("{SELECT} ORDER BY i.created_at, i.id"), [], from_row)
}
pub fn get_item(id: &str) -> Res<Option<PriceItem>> {
    db::row(&format!("{SELECT} WHERE i.id = ?"), [id], from_row)
}
pub fn get_item_by_url(url: &str) -> Res<Option<PriceItem>> {
    db::row(&format!("{SELECT} WHERE i.url = ?"), [url], from_row)
}

/// Verlauf `{at, price, available}`, älteste zuerst; bei `limit` die neuesten Punkte.
pub fn history(id: &str, limit: f64) -> Res<Vec<Value>> {
    let mut points = db::rows(
        "SELECT checked_at, price, available FROM price_history WHERE item_id = ? ORDER BY checked_at DESC, id DESC LIMIT ?",
        params![id, limit.round().clamp(1.0, 1000.0) as i64],
        |r| Ok(json!({ "at": r.get::<_, String>(0)?, "price": num(r.get(1)?), "available": r.get::<_, Option<bool>>(2)? })),
    )?;
    points.reverse();
    Ok(points)
}

pub struct NewItem {
    pub name: String,
    pub url: String,
    pub shop: Option<String>,
    pub currency: String,
    pub target_price: Option<f64>,
    pub interval_minutes: i64,
}

/// Legt den Artikel an. Der erste Verlaufspunkt kommt von `record_check`.
pub fn create_item(n: NewItem) -> Res<PriceItem> {
    let id = uuid();
    db::run(
        "INSERT INTO price_items (id, name, url, shop, currency, target_price, interval_minutes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params![id, n.name, n.url, n.shop, n.currency, n.target_price, n.interval_minutes, now_iso()],
    )?;
    get_item(&id)?.ok_or(Fail("Artikel nicht gefunden".into()))
}

/// Änderungen an einem Artikel; leere Felder bleiben, wie sie sind.
#[derive(Default)]
pub struct ItemPatch {
    pub name: Option<String>,
    pub target_price: Option<Option<f64>>,
    pub interval_minutes: Option<i64>,
    pub active: Option<bool>,
}

pub fn update_item(id: &str, p: ItemPatch) -> Res<Option<PriceItem>> {
    db::transaction(|| {
        if let Some(v) = p.name {
            db::run("UPDATE price_items SET name = ? WHERE id = ?", params![v, id])?;
        }
        if let Some(v) = p.target_price {
            // Neues Ziel: Meldung wieder möglich
            db::run("UPDATE price_items SET target_price = ?, alerted_price = NULL WHERE id = ?", params![v, id])?;
        }
        if let Some(v) = p.interval_minutes {
            db::run("UPDATE price_items SET interval_minutes = ? WHERE id = ?", params![v, id])?;
        }
        if let Some(v) = p.active {
            db::run("UPDATE price_items SET active = ? WHERE id = ?", params![v, id])?;
        }
        Ok(())
    })?;
    get_item(id)
}

pub fn delete_item(id: &str) -> Res<bool> {
    Ok(db::run("DELETE FROM price_items WHERE id = ?", [id])? > 0)
}

/// Aktive Artikel, deren Prüfintervall abgelaufen ist (nie geprüfte zuerst).
pub fn due_items() -> Res<Vec<PriceItem>> {
    let now = now_ms();
    let checked = |i: &PriceItem| i.last_checked_at.as_deref().and_then(parse_date).unwrap_or(0);
    let mut due: Vec<PriceItem> = list_items()?.into_iter().filter(|i| i.active && now - checked(i) >= i.interval_minutes * 60_000).collect();
    due.sort_by_key(checked);
    Ok(due)
}

/// Vergleicht den neuen Preis: Ereignisse und der Preis, zu dem zuletzt gemeldet wurde. Den Zielpreis meldet Apex einmal
/// je Unterschreitung, wieder scharf, sobald der Preis darüber liegt.
fn compare(last: Option<f64>, target: Option<f64>, mut alerted: Option<f64>, new: f64) -> (Vec<PriceEvent>, Option<f64>) {
    let below = |a: Option<f64>| a.is_some_and(|a| new < a - 1e-9);
    let mut events = vec![];
    if below(last) {
        events.push(PriceEvent { kind: "drop", old_price: last, price: Some(new) });
    }
    match target {
        Some(t) if new <= t => {
            if alerted.is_none() || below(alerted) {
                events.push(PriceEvent { kind: "target", old_price: last, price: Some(new) });
                alerted = Some(new);
            }
        }
        Some(_) => alerted = None,
        None => {}
    }
    (events, alerted)
}

/// Schreibt eine erfolgreiche Prüfung: Verlaufspunkt, Stand am Artikel und die Ereignisse.
pub fn record_check(item: &PriceItem, offer: &Offer) -> Res<Vec<PriceEvent>> {
    let alerted: Option<f64> = db::row("SELECT alerted_price FROM price_items WHERE id = ?", [&item.id], |r| r.get(0))?.flatten();
    let (events, alerted) = compare(item.last_price, item.target_price, alerted, offer.price);
    let now = now_iso();
    db::transaction(|| {
        db::run(
            "INSERT INTO price_history (item_id, checked_at, price, currency, available) VALUES (?, ?, ?, ?, ?)",
            params![item.id, now, offer.price, offer.currency, offer.available],
        )?;
        db::run(
            "UPDATE price_items SET last_price = ?, currency = ?, last_checked_at = ?, last_error = NULL, alerted_price = ? WHERE id = ?",
            params![offer.price, offer.currency, now, alerted, item.id],
        )
    })?;
    Ok(events)
}

/// Hält einen Fehlschlag fest. Der Verlauf bleibt unberührt; der nächste Versuch kommt nach dem Intervall.
pub fn record_failure(id: &str, error: &str) -> Res<()> {
    db::run("UPDATE price_items SET last_checked_at = ?, last_error = ? WHERE id = ?", params![now_iso(), cut(error, 400), id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(last: Option<f64>, target: Option<f64>, alerted: Option<f64>, new: f64) -> (Vec<&'static str>, Option<f64>) {
        let (e, a) = compare(last, target, alerted, new);
        (e.iter().map(|e| e.kind).collect(), a)
    }

    #[test]
    fn meldet_ziel_einmal_je_unterschreitung() {
        assert_eq!(kinds(None, Some(50.0), None, 60.0), (vec![], None));
        assert_eq!(kinds(Some(60.0), Some(50.0), None, 49.0), (vec!["drop", "target"], Some(49.0)));
        assert_eq!(kinds(Some(49.0), Some(50.0), Some(49.0), 49.0), (vec![], Some(49.0)));
        assert_eq!(kinds(Some(49.0), Some(50.0), Some(49.0), 55.0), (vec![], None));
    }

    #[test]
    fn preise_lesen() {
        assert_eq!(clean_price(&json!("12,99")), Some(12.99));
        assert_eq!(clean_price(&json!(0)), None);
        assert_eq!(clean_price(&json!(null)), None);
        assert_eq!(clean_interval(Some(1.0)), 15);
    }
}
