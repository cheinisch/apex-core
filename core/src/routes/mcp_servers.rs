//! Fremde MCP-Server verwalten (Einstellungen → MCP-Server). Logik in `mcp_client`.
//! Tokens verlassen den Core nie.

use crate::mcp_client::{self, Server};
use crate::util::*;
use axum::extract::Path;
use axum::routing::{get, patch, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/mcp-servers", get(|| async { list() }).post(add))
        .route("/mcp-servers/{name}", patch(change).delete(remove))
        .route("/mcp-servers/{name}/test", post(test))
}

fn view(s: &Server) -> Value {
    json!({ "name": s.name, "url": s.url, "hasToken": s.has_token(), "allowWrite": s.allow_write })
}

fn list() -> Api {
    ok(mcp_client::servers()?.iter().map(view).collect::<Vec<_>>())
}

fn find(name: &str) -> Result<Server, ApiError> {
    mcp_client::servers()?.into_iter().find(|s| s.name == name).ok_or_else(|| bad(404, "MCP-Server nicht gefunden"))
}

/// `{name, url, token?, allowWrite?}` → 201; 400 bei ungültiger Eingabe, 409 wenn der Name vergeben ist.
async fn add(JsonBody(b): JsonBody) -> Api {
    let name = b["name"].as_str().unwrap_or("").trim();
    if find(name).is_ok() {
        return Err(bad(409, "Diesen Namen gibt es schon"));
    }
    let url = b["url"].as_str().unwrap_or("").trim();
    let token = b["token"].as_str().unwrap_or("").trim();
    mcp_client::add(name, url, token, b["allowWrite"] == json!(true)).or_status(400)?;
    created(view(&find(name)?))
}

/// `{url?, token?, allowWrite?}`; ein leerer `token` entfernt ihn.
async fn change(Path(name): Path<String>, JsonBody(b): JsonBody) -> Api {
    let url = b["url"].as_str().map(str::trim);
    let token = b["token"].as_str().map(str::trim);
    if !mcp_client::update(&name, url, token, b["allowWrite"].as_bool()).or_status(400)? {
        return Err(bad(404, "MCP-Server nicht gefunden"));
    }
    ok(view(&find(&name)?))
}

async fn remove(Path(name): Path<String>) -> Api {
    if !mcp_client::remove(&name)? {
        return Err(bad(404, "MCP-Server nicht gefunden"));
    }
    no_content()
}

/// Verbindet und listet die Werkzeuge → `{tools}`; 502, wenn der Server nicht antwortet.
async fn test(Path(name): Path<String>) -> Api {
    let server = find(&name)?;
    ok(json!({ "tools": mcp_client::inspect(&server).await.or_status(502)? }))
}
