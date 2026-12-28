//! Karten im Chat stehen als Codeblock mit JSON in der Antwort; das Dashboard und die App zeichnen sie.

use serde_json::{json, Value};

/// Aktienkarte: höchstens drei Aktien, jede nur einmal.
pub fn stock_block(items: &[Value]) -> String {
    let mut unique: Vec<&Value> = vec![];
    for i in items {
        if unique.len() < 3 && !unique.iter().any(|u| u["symbol"] == i["symbol"]) {
            unique.push(i);
        }
    }
    format!("```stock\n{}\n```", json!({ "items": unique }).to_string().replace('`', ""))
}

pub fn weather_block(card: &Value) -> String {
    format!("```weather\n{}\n```", card.to_string().replace('`', ""))
}

/// Eine Wetterkarte je Ort; fragen mehrere Arbeiter denselben Ort ab, gilt die letzte.
pub fn weather_blocks(cards: &Value) -> Vec<String> {
    let mut places: Vec<&Value> = vec![];
    for c in cards.as_array().into_iter().flatten() {
        match places.iter_mut().find(|p| p["place"] == c["place"]) {
            Some(p) => *p = c,
            None => places.push(c),
        }
    }
    places.into_iter().map(weather_block).collect()
}
