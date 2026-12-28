//! Verbindung zu Vane (Websuche).

use crate::http::tools_get;
use crate::search::{vane_models, vane_url};
use crate::util::*;
use axum::routing::get;
use axum::Router;

pub fn router() -> Router {
    Router::new().route("/vane/status", get(status))
}

/// Verbindung prüfen (Adresse aus den Einstellungen): `{providers, chatModel, embedModel}`; 502, wenn nicht erreichbar.
async fn status() -> Api {
    let Some(url) = vane_url() else { return Err(bad(400, "Keine Vane-Adresse hinterlegt")) };
    let mut params = vec![("url", url)];
    params.extend(vane_models());
    ok(tools_get(&format!("/vane/status?{}", query_string(&params))).await.or_status(502)?)
}
