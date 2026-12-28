//! Zufällige Begrüßung oder Verabschiedung, ohne Modell.

use super::Params;
use crate::auth::display_name;
use crate::salutations::render;
use crate::timezone::{app_timezone, parse};
use crate::util::*;
use axum::routing::get;
use axum::Router;

pub fn router() -> Router {
    Router::new().route("/salutations", get(salutation))
}

/// Zeitzone: `timezone` oder die Einstellung. Der Name ist optional (Standard: Anzeigename des Kontos) und wird nur für
/// diese Antwort verwendet.
async fn salutation(q: Params) -> Api {
    let own = |k: &str, d: &str| q.get(k).cloned().unwrap_or_else(|| d.into());
    let (kind, style) = (own("kind", "greeting"), own("style", "time"));
    if !["greeting", "farewell"].contains(&kind.as_str()) {
        return Err(bad(400, "kind muss greeting oder farewell sein"));
    }
    if !["normal", "time"].contains(&style.as_str()) {
        return Err(bad(400, "style muss normal oder time sein"));
    }
    let name_tz = q.get("timezone").map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).unwrap_or_else(app_timezone);
    let Some(tz) = parse(&name_tz) else { return Err(bad(400, "Unbekannte IANA-Zeitzone")) };
    let name = q.get("name").cloned().or_else(display_name);
    if name.as_ref().is_some_and(|n| len(n) > 200) {
        return Err(bad(400, "name ist zu lang"));
    }
    ok(render(&kind, &style, tz, &name_tz, name.as_deref()))
}
