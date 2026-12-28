//! Recherche-Agent: beantwortet eine Frage mit Hilfe der Websuche (Tools-Dienst: Vane oder Firecrawl, je nach Verfügbarkeit).
//! Ein eigener Lauf, unabhängig vom Chat: nur das Werkzeug `research`, keine Denkphase, kein Verlauf.

use super::specialists::model_for;
use crate::agent_status::begin_run;
use crate::ollama::complete;
use crate::prompts::RESEARCH_SYSTEM;
use crate::tools::{research, tool_named};
use crate::util::*;
use serde_json::{json, Value};

/// `{answer, sources, model}`
pub async fn run_research_agent(question: &str) -> Res<Value> {
    let run = begin_run("research", question);
    run.end(work(question).await)
}

async fn work(question: &str) -> Res<Value> {
    let (base, model) = model_for("research")?;
    let mut messages = vec![json!({ "role": "system", "content": RESEARCH_SYSTEM }), json!({ "role": "user", "content": question })];

    // 1. Runde: das Modell soll die Suche selbst anstoßen. Tut es das nicht, startet sie direkt mit der Frage.
    let first = complete(&base, &model, &messages, Some(&[tool_named("research")]), 180).await?;
    let asked = first.tool_calls.iter().find(|c| c["function"]["name"] == json!("research")).map(|c| arg(&c["function"]["arguments"], "query"));
    let found = research(asked.as_deref().unwrap_or(question)).await?;
    if let Some(e) = found["error"].as_str() {
        return fail(e);
    }

    // 2. Runde: aus den Suchergebnissen eine Antwort formulieren (ohne Werkzeuge).
    let sources = found["sources"].as_array().cloned().unwrap_or_default();
    let list: Vec<String> = sources
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}. {} – {}", i + 1, s["title"].as_str().unwrap_or(""), s["url"].as_str().unwrap_or("")))
        .collect();
    let results = found["answer"].as_str().unwrap_or("");
    messages.push(json!({
        "role": "user",
        "content": format!("Suchergebnisse:\n{results}\n\nQuellen:\n{}\n\nBeantworte die Frage auf dieser Grundlage.", list.join("\n")),
    }));
    let summary = complete(&base, &model, &messages, None, 180).await?;
    Ok(json!({ "answer": summary.text.trim(), "sources": sources, "model": model }))
}
