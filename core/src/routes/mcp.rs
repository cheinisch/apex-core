//! MCP-Server (Streamable HTTP, zustandslos) für fremde Agenten. Nur lesend.
//! Anmeldung ausschließlich mit einem eigenen API-Schlüssel (`apex-core mcp-key create <Name>`),
//! geprüft in `auth::require_auth`.

use crate::db;
use crate::memory_store;
use crate::routes::memories::search_memories_for_mcp;
use crate::util::*;
use axum::routing::post;
use axum::Router;
use serde_json::{json, Value};

const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_CHARS: usize = 4000;

pub fn router() -> Router {
    // Kein Server-Stream: GET und DELETE sind laut Spezifikation mit 405 zu beantworten.
    Router::new().route("/mcp", post(handle).get(unsupported).delete(unsupported))
}

async fn unsupported() -> Api {
    Err(bad(405, "Nur POST"))
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": { "readOnlyHint": true },
    })
}

fn tools() -> Value {
    let limit = json!({ "type": "integer", "minimum": 1, "maximum": 100 });
    json!([
        tool("list_conversations", "Neueste Unterhaltungen in Apex.", json!({ "limit": limit }), &[]),
        tool(
            "get_messages",
            "Letzte Nachrichten einer Unterhaltung.",
            json!({ "conversation_id": { "type": "string" }, "limit": limit }),
            &["conversation_id"]
        ),
        tool("search_memories", "Apex-Gedächtnis durchsuchen.", json!({ "query": { "type": "string" }, "limit": limit }), &["query"]),
    ])
}

fn limit_of(args: &Value) -> usize {
    args["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize
}

fn list_conversations(limit: usize) -> Res<Value> {
    let rows = db::rows("SELECT id, title, created_at FROM conversations ORDER BY created_at DESC LIMIT ?", [limit as i64], |r| {
        Ok(json!({ "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "createdAt": r.get::<_, String>(2)? }))
    })?;
    Ok(json!(rows))
}

fn get_messages(conversation: &str, limit: usize) -> Res<Value> {
    let mut rows = db::rows(
        "SELECT role, content, created_at FROM messages WHERE conversation_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2",
        rusqlite::params![conversation, limit as i64],
        |r| {
            let content: String = r.get(1)?;
            Ok(json!({ "role": r.get::<_, String>(0)?, "content": cut(&content, MAX_CHARS), "createdAt": r.get::<_, String>(2)? }))
        },
    )?;
    rows.reverse();
    Ok(json!(rows))
}

/// Ergebnis eines Werkzeugs; `Err` wird als Werkzeugfehler gemeldet, nicht als Protokollfehler.
async fn call(name: &str, args: &Value) -> Result<Value, String> {
    let limit = limit_of(args);
    let text = |key: &str| args[key].as_str().filter(|s| !s.trim().is_empty()).ok_or(format!("{key} fehlt"));
    match name {
        "list_conversations" => list_conversations(limit).map_err(|e| e.0),
        "get_messages" => get_messages(text("conversation_id")?, limit).map_err(|e| e.0),
        "search_memories" => {
            let all = memory_store::list();
            search_memories_for_mcp(text("query")?, &all, limit).await
        }
        _ => Err(format!("Unbekanntes Werkzeug: {name}")),
    }
}

async fn handle(JsonBody(req): JsonBody) -> Api {
    // Benachrichtigungen und Antworten haben keine id bzw. keine Methode.
    let (Some(id), Some(method)) = (req.get("id").cloned(), req["method"].as_str()) else {
        return Ok(reply(202, &json!(null)));
    };
    let params = &req["params"];
    let result = match method {
        "initialize" => {
            let wanted = params["protocolVersion"].as_str().unwrap_or("");
            let version = PROTOCOLS.iter().find(|v| **v == wanted).unwrap_or(&PROTOCOLS[0]);
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "apex", "version": env!("CARGO_PKG_VERSION") },
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => match call(params["name"].as_str().unwrap_or(""), &params["arguments"]).await {
            Ok(v) => json!({ "content": [{ "type": "text", "text": v.to_string() }], "isError": false }),
            Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
        },
        _ => return ok(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Methode unbekannt" } })),
    };
    ok(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}
