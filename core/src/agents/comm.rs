//! Comm, der Kommunikations-Agent. Läuft im Tools-Dienst (`tools/app/comm_agent.py`). Kanäle, Zugangsdaten und
//! Zustellung gehören dem Core (`comm.rs`); der Agent bekommt den Stand der Kanäle und die letzten Meldungen mit und
//! liefert Zustellaufträge als Vorschläge (`actions`) zurück. Der Core stellt zu, mit Rückfall auf die Web-Liste.

use super::specialists::base_body;
use super::tool_reply;
use crate::agent_status::begin_run;
use crate::comm::{channel_status, clean_channels, clean_priority, deliver, list_notifications, Message};
use crate::http::{secs, tools_post_long};
use crate::push::PushResult;
use crate::util::*;
use serde::Serialize;
use serde_json::{json, Value};

const MAX_ACTIONS: usize = 3;

#[derive(Clone, Serialize)]
pub struct Delivered {
    pub title: String,
    pub text: String,
    /// Leer, wenn die Zustellung scheiterte.
    pub channels: Vec<String>,
    telegram: Option<String>,
    fallback: bool,
    error: Option<String>,
    pub push: Option<PushResult>,
}

fn report(d: &Delivered) -> String {
    const UNKNOWN: &str = "unbekannter Fehler";
    let error = d.error.as_deref();
    if d.channels.is_empty() {
        return format!("„{}“ wurde nicht gesendet: {}.", d.title, error.unwrap_or(UNKNOWN));
    }
    let names: Vec<&str> = d
        .channels
        .iter()
        .map(|c| match c.as_str() {
            "web" => "Web-Oberfläche",
            "app" => "App",
            "telegram" => "Telegram",
            other => other,
        })
        .collect();
    let mut parts = vec![format!("„{}“ steht in der Meldungsliste ({}).", d.title, names.join(", "))];
    if let Some(t) = d.telegram.as_deref().filter(|t| *t != "sent") {
        parts.push(format!("Telegram fehlgeschlagen: {}.", error.unwrap_or(t)));
    }
    if let Some(p) = &d.push {
        if p.sent > 0 {
            parts.push(format!("Push ans Handy an Firebase übergeben ({} Gerät{}).", p.sent, if p.sent == 1 { "" } else { "e" }));
        }
        if p.skipped.is_some() || p.failed > 0 {
            parts.push(format!("Push nicht zugestellt: {}.", p.skipped.as_deref().or(p.error.as_deref()).unwrap_or(UNKNOWN)));
        }
    } else if d.channels.iter().any(|c| c == "app") {
        parts.push("Wegen niedriger Priorität ging kein Push ans Handy.".into());
    }
    parts.join(" ")
}

async fn work(request: &str, conversation: Option<&str>) -> Res<(Value, Vec<Delivered>)> {
    let recent: Vec<Value> = list_notifications(None, false, 20)?
        .0
        .iter()
        .map(|n| json!({ "createdAt": n.created_at, "title": n.title, "channels": n.channels, "priority": n.priority, "telegram": n.telegram, "read": n.read }))
        .collect();
    let mut body = base_body("comm", request)?;
    body.insert("channels".into(), channel_status()?);
    body.insert("recent".into(), json!(recent));
    let out = tools_post_long("/agents/comm", &Value::Object(body), secs(600)).await?;
    let calls = strings(&out["calls"]).join(" | ");
    println!("[comm] Werkzeugaufrufe: {}", if calls.is_empty() { "keine" } else { &calls });

    let mut delivered = vec![];
    for a in out["actions"].as_array().into_iter().flatten().take(MAX_ACTIONS).filter(|a| a["type"] == json!("send")) {
        let (title, body, priority) = (arg(a, "title"), arg(a, "text"), clean_priority(&a["priority"]));
        let m = Message { priority: &priority, channels: clean_channels(&a["channels"]), kind: "agent", conversation, ..Message::new(&title, &body) };
        delivered.push(match deliver(m).await {
            Ok(d) => Delivered {
                title: d.note.title,
                text: d.note.text,
                channels: d.note.channels,
                telegram: d.note.telegram,
                fallback: d.fallback,
                error: d.note.error,
                push: d.push,
            },
            Err(e) => Delivered { title, text: body, channels: vec![], telegram: None, fallback: false, error: Some(e.0), push: None },
        });
    }
    // Gibt es Zustellaufträge, stammt die Bestätigung aus dem echten Ergebnis, nicht vom Modell.
    let answer = if delivered.is_empty() { out["answer"].clone() } else { json!(delivered.iter().map(report).collect::<Vec<_>>().join(" ")) };
    Ok((json!({ "answer": answer, "model": out["model"], "delivered": delivered }), delivered))
}

/// `{answer, model, delivered}` und die Zustellungen dazu.
pub async fn run_comm_agent(request: &str, conversation: Option<&str>) -> Res<(Value, Vec<Delivered>)> {
    let run = begin_run("comm", request);
    run.end(work(request, conversation).await)
}

/// Chat-Werkzeug `ask_comm_agent`. `sent` sammelt die zugestellten Meldungen, damit der Chat sie selbst anzeigen kann.
pub async fn run_comm_tool(args: &Value, conversation: &str, sent: &mut Vec<Delivered>) -> String {
    let request = arg(args, "request");
    if request.is_empty() {
        return tool_reply(fail("kein Auftrag angegeben"));
    }
    tool_reply(run_comm_agent(&request, Some(conversation)).await.map(|(v, delivered)| {
        sent.extend(delivered.into_iter().filter(|d| !d.channels.is_empty()));
        v
    }))
}
