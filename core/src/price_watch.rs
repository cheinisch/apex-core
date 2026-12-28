//! Preise beobachten: Preis über den Tools-Dienst lesen (`GET /price?url=`), Verlauf schreiben und Ereignisse melden.
//! Der Tools-Dienst speichert nichts, der Verlauf liegt hier im Core.

use crate::comm::{deliver, Message};
use crate::http::{body_json, secs, HTTP, TOOLS_URL};
use crate::price_store::*;
use crate::util::*;

/// Liest den aktuellen Preis einer Produktseite. Fehler mit dem Grund aus dem Tools-Dienst, z. B. „Kein strukturierter Preis …“.
pub async fn fetch_offer(url: &str) -> Res<Offer> {
    let r = HTTP
        .get(format!("{}/price?url={}", *TOOLS_URL, enc(url)))
        .timeout(secs(30))
        .send()
        .await
        .map_err(|e| Fail(format!("Werkzeugdienst nicht erreichbar: {}", Fail::from(e))))?;
    let status = r.status();
    let v = body_json(r).await;
    if !status.is_success() {
        let detail = v.ok().and_then(|v| v["detail"].as_str().map(String::from));
        return fail(detail.unwrap_or_else(|| format!("Werkzeugdienst antwortet mit {}", status.as_u16())));
    }
    let v = v?;
    let own = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(String::from);
    Ok(Offer {
        shop: own("shop"),
        name: own("name"),
        price: v["price"].as_f64().ok_or(Fail("Werkzeugdienst lieferte keinen Preis".into()))?,
        currency: own("currency").unwrap_or_else(|| "EUR".into()),
        available: v["available"].as_bool(),
    })
}

/// Betrag in deutscher Schreibweise, z. B. „1.299,00 €“.
fn money(n: f64, currency: &str) -> String {
    let symbol = match currency {
        "EUR" => "€",
        "USD" => "$",
        "GBP" => "£",
        c => c,
    };
    let fixed = format!("{n:.2}");
    let (whole, cents) = fixed.split_once('.').unwrap_or((&fixed, "00"));
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(c);
    }
    format!("{grouped},{cents}\u{a0}{symbol}")
}

/// Meldet Ereignisse über die Kommunikation. Zielpreis erreicht: normale Meldung (auch Telegram). Preisfall: nur die
/// Web-Liste (`low`), und erst ab 1 %, damit Centbeträge nicht jede Prüfung füllen.
async fn announce(item: &PriceItem, price: f64, currency: &str, events: &[PriceEvent]) {
    let shop = item.shop.as_ref().map(|s| format!(" bei {s}")).unwrap_or_default();
    let now = money(price, currency);
    for e in events {
        let (title, text, priority) = match e.old_price {
            _ if e.kind == "target" => {
                let goal = money(item.target_price.unwrap_or(price), currency);
                (format!("Zielpreis erreicht: {}", item.name), format!("{} kostet {now}{shop} (Ziel {goal}).\n{}", item.name, item.url), "normal")
            }
            Some(old) if (old - price) / old >= 0.01 => {
                (format!("Preis gefallen: {}", item.name), format!("{}: {} → {now}{shop}.\n{}", item.name, money(old, currency), item.url), "low")
            }
            _ => continue,
        };
        if let Err(e) = deliver(Message { priority, kind: "price", ..Message::new(&title, &text) }).await {
            eprintln!("Preismeldung fehlgeschlagen: {e}");
        }
    }
}

pub struct CheckResult {
    pub item: PriceItem,
    /// Preis, vorheriger Preis und Ereignisse oder der Grund des Fehlschlags.
    pub outcome: Res<(f64, Option<f64>, Vec<PriceEvent>)>,
}

/// Prüft einen Artikel jetzt: Preis lesen, Verlaufspunkt schreiben, Ereignisse melden.
pub async fn check_item(item: PriceItem) -> Res<CheckResult> {
    let outcome = match fetch_offer(&item.url).await {
        Ok(offer) => {
            let events = record_check(&item, &offer)?;
            announce(&item, offer.price, &offer.currency, &events).await;
            Ok((offer.price, item.last_price, events))
        }
        Err(e) => {
            record_failure(&item.id, &e.0)?;
            Err(e)
        }
    };
    Ok(CheckResult { item: get_item(&item.id)?.unwrap_or(item), outcome })
}

pub const DUPLICATE: &str = "Dieser Artikel wird schon beobachtet";

/// Nimmt einen Artikel in die Beobachtung auf und schreibt den ersten Verlaufspunkt. Fehler bei Duplikat oder voller Liste.
pub async fn start_watching(url: &str, name: Option<String>, target: Option<f64>, interval: i64, offer: Offer) -> Res<(PriceItem, Vec<PriceEvent>)> {
    if get_item_by_url(url)?.is_some() {
        return fail(DUPLICATE);
    }
    if list_items()?.len() >= MAX_ITEMS {
        return fail(format!("Höchstens {MAX_ITEMS} beobachtete Artikel"));
    }
    let name = name.or(offer.name.clone()).or(offer.shop.clone()).unwrap_or_else(|| url.into());
    let item = create_item(NewItem {
        name: cut(&name, NAME_MAX).into(),
        url: url.into(),
        shop: offer.shop.clone(),
        currency: offer.currency.clone(),
        target_price: target,
        interval_minutes: interval,
    })?;
    let events = record_check(&item, &offer)?;
    announce(&item, offer.price, &offer.currency, &events).await;
    Ok((get_item(&item.id)?.unwrap_or(item), events))
}

/// Prüft alle fälligen Artikel nacheinander (mit Pause zwischen den Shops).
pub async fn run_due_prices() -> Res<()> {
    for (i, item) in due_items()?.into_iter().enumerate() {
        if i > 0 {
            sleep_ms(1000).await;
        }
        let r = check_item(item).await?;
        if let Err(e) = r.outcome {
            eprintln!("Preisprüfung „{}“ fehlgeschlagen: {e}", r.item.name);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn deutsche_betraege() {
        assert_eq!(super::money(1299.0, "EUR"), "1.299,00\u{a0}€");
        assert_eq!(super::money(1234567.891, "CHF"), "1.234.567,89\u{a0}CHF");
        assert_eq!(super::money(9.5, "USD"), "9,50\u{a0}$");
    }
}
