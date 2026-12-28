//! Nordlicht (NOAA SWPC), Astronomie (offline berechnet) und Raketenstarts (Launch Library 2) kommen vom Tools-Dienst.

use super::Params;
use crate::agents::specialists::{aurora_min_kp, home, launches_limit};
use crate::http::proxy_tools_get;
use crate::settings_store;
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::json;

pub fn router() -> Router {
    Router::new()
        .route("/aurora", get(aurora))
        .route("/astronomy", get(astronomy))
        .route("/astronomy/moon", get(moon))
        .route("/launches", get(launches))
}

fn need(setting: &str, off: &str) -> Result<(), ApiError> {
    if settings_store::enabled(setting) {
        Ok(())
    } else {
        Err(bad(404, off))
    }
}

/// Nordlicht-Lage; mit Heimatstandort dazu die Ovation-Wahrscheinlichkeit und die Kp-Werte für diesen Ort.
async fn aurora(q: Params) -> Api {
    need("auroraEnabled", "Nordlicht-Quelle ist in den Einstellungen abgeschaltet")?;
    let kp = q.get("minKp").and_then(|k| number_of(k)).filter(|k| (1.0..=9.0).contains(k)).unwrap_or_else(aurora_min_kp);
    let place = home().map(|(lat, lon)| format!("&lat={lat}&lon={lon}")).unwrap_or_default();
    proxy_tools_get(&format!("/aurora?min_kp={kp}{place}"), "Nordlicht-Daten nicht erreichbar").await
}

/// Ort aus `?lat=&lon=`, ohne Angabe der Heimatstandort aus den Einstellungen.
fn place(q: &Params) -> Result<(f64, f64), ApiError> {
    let own = |k: &str, home: Option<f64>| match q.get(k) {
        Some(v) if !v.is_empty() => number_of(v),
        Some(_) => None,
        None => home,
    };
    let h = home();
    own("lat", h.map(|h| h.0))
        .zip(own("lon", h.map(|h| h.1)))
        .ok_or_else(|| bad(400, "Kein Standort: lat und lon angeben oder den Heimatstandort setzen"))
}

const ASTRONOMY_OFF: &str = "Astronomie ist in den Einstellungen abgeschaltet";
const ASTRONOMY_DOWN: &str = "Astronomie-Berechnung nicht erreichbar";

async fn astronomy(q: Params) -> Api {
    need("astronomyEnabled", ASTRONOMY_OFF)?;
    let (lat, lon) = place(&q)?;
    proxy_tools_get(&format!("/astronomy?lat={lat}&lon={lon}"), ASTRONOMY_DOWN).await
}

/// Mondabstände: Entfernung Erde–Mond, Phasen, Abstand zu Planeten/Sternen (`?target=` ein Ziel, `?days=` bis 60).
async fn moon(q: Params) -> Api {
    need("astronomyEnabled", ASTRONOMY_OFF)?;
    let (lat, lon) = place(&q)?;
    let days = q.get("days").and_then(|d| number_of(d)).filter(|d| *d != 0.0).unwrap_or(30.0).round().clamp(1.0, 60.0);
    let target = q.get("target").map(|t| t.trim()).filter(|t| !t.is_empty()).map(|t| format!("&target={}", enc(cut(t, 40)))).unwrap_or_default();
    proxy_tools_get(&format!("/astronomy/moon?lat={lat}&lon={lon}&days={days}{target}"), ASTRONOMY_DOWN).await
}

/// Anstehende Raketenstarts; Anzahl aus `?limit=` oder `settings.launchesLimit` (Vorgabe 5).
async fn launches(q: Params) -> Api {
    need("launchesEnabled", "Raketenstarts sind in den Einstellungen abgeschaltet")?;
    let limit = launches_limit(&q.get("limit").map_or_else(|| settings_store::read()["launchesLimit"].clone(), |l| json!(l)));
    proxy_tools_get(&format!("/launches?limit={limit}"), "Raketenstart-Daten nicht erreichbar").await
}
