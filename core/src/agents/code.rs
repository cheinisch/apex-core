//! Programmier-Agent: schreibt Code zu einer Aufgabe. Er führt den Code nicht aus, es gibt keine Werkzeuge.
//! Ein Modell, ein Aufruf; das Ergebnis ist Markdown mit einem Codeblock, den der Chat anzeigt.

use super::specialists::model_for;
use crate::agent_status::begin_run;
use crate::ollama::complete;
use crate::prompts::CODE_SYSTEM;
use crate::util::Res;
use serde_json::{json, Value};

/// `{answer, model}`
pub async fn run_code_agent(task: &str, language: Option<&str>) -> Res<Value> {
    let work = async {
        let (base, model) = model_for("code")?;
        let ask = match language {
            Some(l) => format!("Sprache: {l}\n\nAufgabe: {task}"),
            None => format!("Aufgabe: {task}"),
        };
        let messages = [json!({ "role": "system", "content": CODE_SYSTEM }), json!({ "role": "user", "content": ask })];
        let r = complete(&base, &model, &messages, None, 300).await?;
        Ok(json!({ "answer": r.text.trim(), "model": model }))
    };
    let run = begin_run("code", task);
    run.end(work.await)
}
