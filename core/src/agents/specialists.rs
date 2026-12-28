//! Fachagenten. Wetter, Astronomie (`astro`: Nordlicht, Mond, Sterne, Raketenstarts, Tierkreis), Warnungen, Aktien, Nachrichten und
//! Routen laufen in Python (`tools/app/specialists.py`, `tools/app/route_agent.py`); der Core reicht nur Ollama-Adresse,
//! Modell, Zeitzone und Einstellungen durch. Der Agent für Termine, Aufgaben und Notizen (`calendar`) läuft ebenfalls in
//! Python (`tools/app/calendar_agent.py`); der Core gibt ihm nur pro Anfrage die Nextcloud-Zugangsdaten mit.

use super::tool_reply;
use crate::agent_status::{agent_model, begin_run};
use crate::http::tools_post;
use crate::news_store::active_feeds;
use crate::nextcloud::nextcloud_config;
use crate::timezone::app_timezone;
use crate::util::*;
use crate::{ollama, settings_store};
use serde_json::{json, Map, Value};

pub const SPECIALIST_IDS: [&str; 7] = ["weather", "astro", "warnings", "stocks", "news", "calendar", "route"];

/// Ollama-Adresse und Modell eines Agenten; Fehler, wenn eines fehlt.
pub fn model_for(id: &str) -> Res<(String, String)> {
    let (base, model) = (ollama::url(), agent_model(id));
    if base.is_empty() {
        return fail("Keine Ollama-Adresse hinterlegt");
    }
    if model.is_empty() {
        return fail("Kein Modell gewählt");
    }
    Ok((base, model))
}

fn pick(s: &Value, key: &str, allowed: &[&'static str]) -> &'static str {
    allowed.iter().find(|a| s[key].as_str() == Some(a)).unwrap_or(&allowed[0])
}

/// Gemeinsame Angaben für alle Python-Agenten: Ollama, Modell, Zeitzone, Geocoder.
pub fn base_body(id: &str, question: &str) -> Res<Map<String, Value>> {
    let (base, model) = model_for(id)?;
    let s = settings_store::read();
    let mut b = obj(json!({
        "query": question, "ollama_url": base, "model": model, "timezone": app_timezone(),
        "geocoder_provider": pick(&s, "geocoderProvider", &["nominatim", "photon"]),
    }));
    set_opt(&mut b, "geocoder_url", Some(text(&s, "geocoderUrl")).filter(|u| !u.is_empty()));
    Ok(b)
}

/// Heimatstandort aus den Einstellungen.
pub fn home() -> Option<(f64, f64)> {
    let s = settings_store::read();
    Some((to_num(&s["homeLat"])?, to_num(&s["homeLon"])?))
}
/// Kp-Schwelle aus den Einstellungen (1 bis 9), sonst 7 – in Mitteleuropa ist Nordlicht erst ab etwa Kp 7 sichtbar.
pub fn aurora_min_kp() -> f64 {
    to_num(&settings_store::read()["auroraMinKp"]).filter(|k| (1.0..=9.0).contains(k)).unwrap_or(7.0)
}
/// Anzahl der Raketenstarts (1 bis 10), sonst 5.
pub fn launches_limit(v: &Value) -> i64 {
    to_num(v).filter(|n| (1.0..=10.0).contains(n)).unwrap_or(5.0).round() as i64
}

/// Standort und Himmelsquellen aus den Einstellungen (für den Astronomie-Agenten und den Supervisor); eine abgeschaltete Quelle fehlt im Body.
pub fn add_sky(b: &mut Map<String, Value>) {
    let s = settings_store::read();
    set_opt(b, "home_name", Some(text(&s, "homeName")).filter(|n| !n.is_empty()));
    if let Some((lat, lon)) = home() {
        b.insert("home_lat".into(), num(lat));
        b.insert("home_lon".into(), num(lon));
    }
    if settings_store::enabled("auroraEnabled") {
        b.insert("aurora_min_kp".into(), num(aurora_min_kp()));
    }
    b.insert("astronomy".into(), json!(settings_store::enabled("astronomyEnabled")));
    if settings_store::enabled("launchesEnabled") {
        b.insert("launches_limit".into(), json!(launches_limit(&s["launchesLimit"])));
    }
}

/// Feeds des News-Agenten aus den Einstellungen (nur aktive); leer heißt: keine eingerichtet, der Agent sagt das.
pub fn add_news(b: &mut Map<String, Value>) -> Res<()> {
    b.insert("news_feeds".into(), json!(active_feeds()?));
    Ok(())
}

/// Aktueller Standort des Nutzers; gilt nur für eine Anfrage und wird nie gespeichert.
#[derive(Clone, Copy)]
pub struct Origin {
    pub lat: f64,
    pub lon: f64,
}

/// Routen-Agent im Tools-Dienst. `origin` ist der aktuelle Standort, falls der Nutzer ihn geteilt hat.
pub async fn run_route_agent(question: &str, origin: Option<Origin>) -> Res<Value> {
    let s = settings_store::read();
    let mut b = base_body("route", question)?;
    b.insert("routing_provider".into(), json!(pick(&s, "routingProvider", &["osrm", "valhalla"])));
    set_opt(&mut b, "routing_url", Some(text(&s, "routingUrl")).filter(|u| !u.is_empty()));
    b.insert("profile".into(), json!(pick(&s, "routingProfile", &["driving", "cycling", "walking"])));
    if let Some(o) = origin {
        b.insert("origin_lat".into(), num(o.lat));
        b.insert("origin_lon".into(), num(o.lon));
    }
    tools_post("/agents/route", &Value::Object(b)).await
}

async fn work(id: &str, question: &str, origin: Option<Origin>) -> Res<Value> {
    if id == "route" {
        return run_route_agent(question, origin).await;
    }
    let mut b = Map::new();
    match id {
        "calendar" => {
            // Die Zugangsdaten gehen nur mit dieser Anfrage mit.
            let Some(cfg) = nextcloud_config() else {
                return fail("Nextcloud ist nicht verbunden – bitte in den Einstellungen unter Dienste eintragen.");
            };
            b.insert("cfg".into(), json!(cfg));
        }
        "astro" => add_sky(&mut b),
        "news" => add_news(&mut b)?,
        _ => {}
    }
    let mut body = base_body(id, question)?;
    if id == "calendar" {
        body.remove("geocoder_provider");
        body.remove("geocoder_url");
    }
    body.extend(b);
    tools_post(&format!("/agents/{id}"), &Value::Object(body)).await
}

/// Führt einen Fachagenten aus und meldet den Lauf für die Agenten-Ansicht an: `{answer, model, cards?}`.
pub async fn run_specialist_agent(id: &'static str, question: &str, origin: Option<Origin>) -> Res<Value> {
    let run = begin_run(id, question);
    run.end(work(id, question, origin).await)
}

/// Nimmt eine Kartenliste aus dem Ergebnis eines Agenten heraus.
fn take_cards(result: &mut Value, key: &str) -> Vec<Value> {
    match result.as_object_mut().and_then(|o| o.shift_remove(key)) {
        Some(Value::Array(cards)) => cards,
        _ => vec![],
    }
}

/// Führt einen `ask_<id>_agent`-Aufruf aus. Gibt `None` zurück, wenn es kein Fachagent-Werkzeug ist.
/// Karten gehen nicht ans Modell, sondern über `stocks` und `weather` in die Chat-Antwort. Die Wetterkarte zeigt nur
/// der Wetter-Agent; der Astronomie-Agent fragt das Wetter bloß für die Bewölkung ab.
pub async fn run_specialist_tool(
    name: &str,
    args: &Value,
    stocks: &mut Vec<Value>,
    weather: &mut Vec<Value>,
    origin: Option<Origin>,
) -> Option<String> {
    let id = SPECIALIST_IDS.into_iter().find(|id| name == format!("ask_{id}_agent"))?;
    let question = arg(args, "question");
    if question.is_empty() {
        return Some(tool_reply(fail("keine Frage angegeben")));
    }
    Some(tool_reply(run_specialist_agent(id, &question, origin).await.map(|mut r| {
        stocks.extend(take_cards(&mut r, "cards"));
        let found = take_cards(&mut r, "weatherCards");
        if id == "weather" {
            weather.extend(found);
        }
        r
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cards_leave_the_model_reply() {
        let mut r = json!({ "answer": "Bewölkt", "weatherCards": [{ "place": "Geisenheim" }] });
        assert_eq!(take_cards(&mut r, "weatherCards"), vec![json!({ "place": "Geisenheim" })]);
        assert!(take_cards(&mut r, "cards").is_empty());
        assert_eq!(r, json!({ "answer": "Bewölkt" }));
    }
}
