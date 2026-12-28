//! Geführter Modus für „Wissen über mich“.
//! Zuerst feste Grundfragen (Name, Geburtsdatum, …), danach schlägt das Modell bis zu MAX_DYNAMIC weitere
//! Fragen vor, passend zur bisherigen Datei. Antworten werden vom Modell in die Datei eingearbeitet.
//! Gespeichert wird hier nichts. Schritt, gestellte Fragen und Entwurf liegen beim Dashboard und
//! werden bei jeder Anfrage mitgeschickt.

use crate::profile_assistant::ask_model;
use crate::profile_store::MAX_PROFILE;
use crate::prompts::{INTERVIEW_MERGE, INTERVIEW_NEXT, INTERVIEW_POLISH, INTERVIEW_TOPICS as TOPICS};
use crate::util::*;
use serde_json::{json, Value};

/// Höchstzahl der vom Modell vorgeschlagenen Zusatzfragen.
const MAX_DYNAMIC: usize = 10;
pub const MAX_STEPS: usize = TOPICS.len() + MAX_DYNAMIC;

pub struct InterviewInput {
    pub step: usize,
    pub title: String,
    pub question: String,
    /// Antwort des Nutzers; leer = übersprungen.
    pub answer: String,
    /// Aktuelle Fassung der Datei im Editor.
    pub draft: String,
    /// Alle bisher gestellten Fragen (gegen Wiederholungen).
    pub asked: Vec<String>,
}

fn step(step: usize, topic: Option<(&str, &str)>, content: Option<&str>) -> Value {
    json!({
        "step": step,
        "title": topic.map(|t| t.0),
        "question": topic.map(|t| t.1),
        "content": content,
        "done": topic.is_none(),
    })
}

pub fn start_interview() -> Value {
    step(0, Some(TOPICS[0]), None)
}

/// Antwort zur aktuellen Frage einarbeiten und die nächste Frage bestimmen.
pub async fn answer_interview(input: InterviewInput) -> Res<Value> {
    let answer = input.answer.trim();
    let content = if answer.is_empty() { None } else { Some(merge(&input, answer).await?) };
    let draft = content.as_deref().unwrap_or(&input.draft);
    let next = input.step + 1;
    if let Some(t) = TOPICS.get(next) {
        return Ok(step(next, Some(*t), content.as_deref()));
    }
    let proposal = if next >= MAX_STEPS {
        None
    } else {
        propose_next(draft, &input.asked).await.unwrap_or_else(|e| {
            eprintln!("Geführter Modus: keine weitere Frage ({e})");
            None
        })
    };
    if let Some((title, question)) = proposal {
        return Ok(step(next, Some((&title, &question)), content.as_deref()));
    }
    // Abschluss: Datei am Ende ordnen lassen. Scheitert das, bleibt die bisherige Fassung.
    if draft.trim().is_empty() {
        return Ok(step(next, None, content.as_deref()));
    }
    let polished = match ask_model(INTERVIEW_POLISH, vec![user(format!("Datei:\n{draft}"))]).await.and_then(new_version) {
        Ok(p) => Some(p),
        Err(e) => {
            eprintln!("Geführter Modus: Überarbeitung übersprungen ({e})");
            content
        }
    };
    Ok(step(next, None, polished.as_deref()))
}

fn user(content: String) -> Value {
    json!({ "role": "user", "content": content })
}
fn shown(draft: &str) -> &str {
    if draft.trim().is_empty() {
        "(noch leer)"
    } else {
        draft
    }
}

async fn merge(input: &InterviewInput, answer: &str) -> Res<String> {
    let system = format!("{INTERVIEW_MERGE}\n\nThema: {}", input.title);
    let ask = format!("Aktuelle Datei:\n{}\n\nFrage: {}\n\nAntwort des Nutzers: {answer}", shown(&input.draft), input.question);
    new_version(ask_model(&system, vec![user(ask)]).await?)
}

async fn propose_next(draft: &str, asked: &[String]) -> Res<Option<(String, String)>> {
    let list = if asked.is_empty() { "(keine)".into() } else { asked.iter().map(|q| format!("- {q}")).collect::<Vec<_>>().join("\n") };
    let ask = format!("Aktuelle Datei:\n{}\n\nBereits gestellte Fragen:\n{list}", shown(draft));
    let v = ask_model(INTERVIEW_NEXT, vec![user(ask)]).await?;
    let (title, question) = (cut(&text(&v, "title"), 80).to_string(), cut(&text(&v, "question"), 300).to_string());
    let known = asked.iter().any(|q| q.to_lowercase() == question.to_lowercase());
    Ok((v["done"] != json!(true) && !title.is_empty() && !question.is_empty() && !known).then_some((title, question)))
}

fn new_version(v: Value) -> Res<String> {
    let Some(c) = v["content"].as_str().filter(|c| !c.trim().is_empty()) else { return fail("Das Modell hat keine Fassung geliefert.") };
    if len(c) > MAX_PROFILE {
        return fail("Die neue Fassung ist zu lang.");
    }
    Ok(c.into())
}
