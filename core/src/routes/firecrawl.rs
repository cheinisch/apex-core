//! Verbindung zu Firecrawl (Websuche).

use super::openai_key::key_routes;
use crate::http::tools_post;
use crate::search::{firecrawl_key, firecrawl_url};
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new().route("/firecrawl/status", get(status)).merge(key_routes("/firecrawl/key", "firecrawl", firecrawl_url))
}

/// Verbindung prüfen (Adresse aus den Einstellungen): `{results}`; 502, wenn nicht erreichbar.
async fn status() -> Api {
    let url = firecrawl_url();
    if url.is_empty() {
        return Err(bad(400, "Keine Firecrawl-Adresse hinterlegt"));
    }
    let mut body = obj(json!({ "url": url }));
    set_opt(&mut body, "key", firecrawl_key(&url));
    ok(tools_post("/firecrawl/status", &Value::Object(body)).await.or_status(502)?)
}
