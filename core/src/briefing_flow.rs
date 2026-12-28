//! Liest aus dem Ablauf einer Aufgabe, woraus das Briefing besteht: Jeder Baustein „Agent fragen“, der in
//! „Briefing schreiben“ führt, ist eine Quelle (Reihenfolge von oben nach unten). Die Bausteine „An Android-App senden“,
//! „An Web-App senden“ und „Telegram senden“ dahinter bestimmen, wohin es gemeldet wird (ohne einen: Web und App).

use crate::util::{cut, text};
use serde_json::{json, Value};
use std::collections::HashSet;

pub struct BriefingPlan {
    /// `{agent, task}` je Quelle.
    pub jobs: Vec<Value>,
    /// Zusatzwunsch zur Form des Textes.
    pub wish: String,
    /// Kanäle aus den Sende-Bausteinen; leer = keiner verbunden.
    pub channels: Vec<String>,
}

/// Alle Bausteine, die von `start` aus rückwärts (`from` = "t") bzw. vorwärts (`from` = "s") erreichbar sind.
fn walk<'a>(edges: &'a [Value], start: &'a str, from: &str, to: &str) -> HashSet<&'a str> {
    let mut seen = HashSet::new();
    let mut stack = vec![start];
    while let Some(id) = stack.pop() {
        for next in edges.iter().filter(|e| e[from].as_str() == Some(id)).filter_map(|e| e[to].as_str()) {
            if seen.insert(next) {
                stack.push(next);
            }
        }
    }
    seen
}

/// `None`, wenn der Ablauf keinen Baustein „Briefing schreiben“ hat (dann gilt das Standard-Briefing).
pub fn briefing_plan(flow: &Value) -> Option<BriefingPlan> {
    let nodes = flow["nodes"].as_array()?;
    let edges = flow["edges"].as_array().map(Vec::as_slice).unwrap_or(&[]);
    let is = |n: &Value, t: &str| n["type"].as_str() == Some(t);
    let write = nodes.iter().find(|n| is(n, "action.briefing"))?;
    let id = write["id"].as_str()?;
    let (before, after) = (walk(edges, id, "t", "s"), walk(edges, id, "s", "t"));
    let within = |set: &HashSet<&str>, n: &Value| n["id"].as_str().is_some_and(|i| set.contains(i));

    let mut sources: Vec<&Value> = nodes.iter().filter(|n| is(n, "action.agent") && within(&before, n)).collect();
    let pos = |n: &Value, k: &str| n[k].as_f64().unwrap_or(0.0);
    sources.sort_by(|a, b| pos(a, "y").total_cmp(&pos(b, "y")).then(pos(a, "x").total_cmp(&pos(b, "x"))));
    let jobs = sources
        .iter()
        .map(|n| {
            let agent = text(&n["config"], "agent");
            json!({ "agent": if agent.is_empty() { "weather".into() } else { agent }, "task": cut(&text(&n["config"], "question"), 1000) })
        })
        .collect();

    let mut channels: Vec<String> = vec![];
    for n in nodes.iter().filter(|n| within(&after, n)) {
        let channel = match n["type"].as_str() {
            Some("action.app") => "app",
            Some("action.web") => "web",
            Some("action.telegram") => "telegram",
            _ => continue,
        };
        if !channels.iter().any(|c| c == channel) {
            channels.push(channel.into());
        }
    }
    Some(BriefingPlan { jobs, wish: cut(&text(&write["config"], "text"), 300).into(), channels })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_aus_bausteinen() {
        let n = |id: &str, t: &str, y: i32, config: Value| json!({ "id": id, "type": t, "x": 0, "y": y, "config": config });
        let flow = json!({
            "nodes": [
                n("news", "action.agent", 20, json!({ "agent": "news" })),
                n("wx", "action.agent", 10, json!({ "question": "Wiesbaden" })),
                n("lose", "action.agent", 0, json!({ "agent": "mail" })),
                n("w", "action.briefing", 30, json!({ "text": " kurz " })),
                n("tg", "action.telegram", 40, json!({})),
            ],
            "edges": [{ "s": "news", "t": "w" }, { "s": "wx", "t": "w" }, { "s": "w", "t": "tg" }],
        });
        let p = briefing_plan(&flow).unwrap();
        assert_eq!(json!(p.jobs), json!([{ "agent": "weather", "task": "Wiesbaden" }, { "agent": "news", "task": "" }]));
        assert_eq!(p.wish, "kurz");
        assert_eq!(p.channels, ["telegram"]);
        assert!(briefing_plan(&json!({ "nodes": [] })).is_none());
    }
}
