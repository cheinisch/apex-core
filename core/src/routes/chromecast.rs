//! Chromecast-Suche im Netz über den Tools-Dienst (mDNS). Nur lesend.

use super::Params;
use crate::chromecast::{discover, interface};
use crate::http::tools_get;
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new().route("/chromecast", get(search)).route("/network/interfaces", get(interfaces))
}

async fn search(q: Params) -> Api {
    let timeout = q.get("timeout").and_then(|t| number_of(t)).unwrap_or(5.0).clamp(1.0, 15.0);
    ok(discover(timeout).await.map_err(|_| bad(502, "Chromecast-Suche nicht erreichbar"))?)
}

/// Netzwerkkarten für die Auswahl in den Einstellungen, plus die aktuell gewählte.
async fn interfaces() -> Api {
    let mut v = tools_get("/network/interfaces").await.map_err(|_| bad(502, "Netzwerkkarten konnten nicht gelesen werden"))?;
    v["selected"] = json!(interface());
    ok(v)
}
