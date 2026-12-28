//! Websuche: Der Core gibt alles mit, was eingerichtet ist (Vane und Firecrawl); der Tools-Dienst nimmt, was
//! erreichbar ist. Der Firecrawl-Schlüssel liegt verschlüsselt in der Zeile `firecrawl`, ist an die Adresse
//! gebunden und wird nie ausgeliefert.

use crate::agent_status::agent_model;
use crate::openai_tts::{base_url, open_ai_key};
use crate::util::{set_opt, text};
use crate::{ollama, re, settings_store};
use serde_json::{Map, Value};

fn some(s: String) -> Option<String> {
    Some(s).filter(|s| !s.is_empty())
}

/// Firecrawl-Adresse aus den Einstellungen, ohne Versionsanhang; leer, wenn nichts Gültiges gesetzt ist.
pub fn firecrawl_url() -> String {
    re!(r"/v[12]$").replace(&base_url(&settings_store::read()["firecrawlUrl"]), "").into_owned()
}
pub fn firecrawl_key(url: &str) -> Option<String> {
    open_ai_key("firecrawl", url)
}

/// Adresse aus zwei Einstellungen (IP und Port); `None`, wenn nichts gesetzt ist.
pub fn host_url(host_key: &str, port_key: &str) -> Option<String> {
    let s = settings_store::read();
    let host = text(&s, host_key);
    let host = host.strip_prefix("http://").or(host.strip_prefix("https://")).unwrap_or(&host).trim_end_matches('/');
    let port = text(&s, port_key);
    match (host, port.as_str()) {
        ("", _) => None,
        (h, "") => Some(format!("http://{h}")),
        (h, p) => Some(format!("http://{h}:{p}")),
    }
}
pub fn vane_url() -> Option<String> {
    host_url("vaneHost", "vanePort")
}

/// Gewählte Vane-Modelle aus den Einstellungen; nur gesetzte Felder, der Rest gilt als Vorgabe.
pub fn vane_models() -> Vec<(&'static str, String)> {
    let s = settings_store::read();
    [
        ("chat_provider", "vaneChatProvider"),
        ("chat_model", "vaneChatModel"),
        ("embed_provider", "vaneEmbedProvider"),
        ("embed_model", "vaneEmbedModel"),
    ]
    .into_iter()
    .filter_map(|(k, setting)| Some((k, some(text(&s, setting))?)))
    .collect()
}

/// Ergänzt die Such-Angaben für eine Anfrage an den Tools-Dienst.
pub fn add_search_params(body: &mut Map<String, Value>) {
    set_opt(body, "vane_url", vane_url());
    for (k, v) in vane_models() {
        body.insert(k.into(), v.into());
    }
    if let Some(url) = some(firecrawl_url()) {
        set_opt(body, "firecrawl_key", firecrawl_key(&url));
        body.insert("firecrawl_url".into(), url.into());
    }
    set_opt(body, "summary_ollama_url", some(ollama::url()));
    set_opt(body, "summary_model", some(agent_model("research")));
}
