//! Chromecast-Suche und Netzwerkkarten über den Tools-Dienst.

use crate::http::tools_get;
use crate::re;
use crate::settings_store;
use crate::util::{query_string, Res};
use serde_json::Value;

/// Gewählte Netzwerkkarte (IPv4-Adresse) aus den Einstellungen; leer = Standard.
pub fn interface() -> Option<String> {
    let s = settings_store::read();
    s["chromecastInterface"].as_str().filter(|v| re!(r"^\d{1,3}(\.\d{1,3}){3}$").is_match(v)).map(String::from)
}

/// Sucht Chromecasts über die gewählte Netzwerkkarte.
pub async fn discover(timeout: f64) -> Res<Value> {
    let mut params = vec![("timeout", timeout.to_string())];
    if let Some(i) = interface() {
        params.push(("interface", i));
    }
    tools_get(&format!("/chromecast?{}", query_string(&params))).await
}
