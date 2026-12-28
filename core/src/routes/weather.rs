//! Wetter, Warnungen (DWD, NINA/BBK) und Adresssuche; alles vom Tools-Dienst.

use super::Params;
use crate::http::{body_json, HTTP, TOOLS_URL};
use crate::util::*;
use axum::routing::get;
use axum::Router;

pub fn router() -> Router {
    Router::new()
        .route("/weather", get(|q: Params| async move { at_place("/weather", &q, "Wetterdienst nicht erreichbar").await }))
        .route("/warnings", get(|q: Params| async move { at_place("/warnings", &q, "Warnungen nicht erreichbar").await }))
        .route("/geocode", get(geocode))
}

async fn at_place(path: &str, q: &Params, down: &str) -> Api {
    let own = |k: &str| q.get(k).filter(|v| !v.trim().is_empty()).map(|v| enc(v));
    let (Some(lat), Some(lon)) = (own("lat"), own("lon")) else { return Err(bad(400, "lat und lon sind erforderlich")) };
    let r = HTTP.get(format!("{}{path}?lat={lat}&lon={lon}", *TOOLS_URL)).send().await;
    let r = r.ok().filter(|r| r.status().is_success()).ok_or_else(|| bad(502, down))?;
    ok(body_json(r).await.map_err(|_| bad(502, down))?)
}

async fn geocode(q: Params) -> Api {
    let Some(query) = q.get("q").filter(|q| len(q.trim()) >= 2) else { return Err(bad(400, "q (mind. 2 Zeichen) ist erforderlich")) };
    let down = || bad(502, "Geocoding nicht erreichbar");
    let r = HTTP.get(format!("{}/geocode?q={}", *TOOLS_URL, enc(query))).send().await.map_err(|_| down())?;
    match r.status().as_u16() {
        404 => Err(bad(404, "Adresse nicht gefunden")),
        200..=299 => ok(body_json(r).await.map_err(|_| down())?),
        _ => Err(down()),
    }
}
