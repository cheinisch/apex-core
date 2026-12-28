//! Hält das gewählte Modell im Speicher: prüft im Hintergrund regelmäßig, ob es in Ollama geladen ist,
//! und lädt es nach, wenn nicht. Läuft im Core – unabhängig davon, ob eine Oberfläche offen ist.

use crate::ollama;
use crate::routes::chat::active_phase;
use crate::util::sleep_ms;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

static LOADING: AtomicBool = AtomicBool::new(false);

pub fn is_loading() -> bool {
    LOADING.load(Relaxed)
}

pub async fn ensure_loaded() {
    let (base, model) = (ollama::url(), ollama::settings_model());
    if base.is_empty() || model.is_empty() || !ollama::settings_available().contains(&model) {
        return;
    }
    if is_loading() || active_phase() != "idle" {
        return; // läuft gerade etwas – dann ist das Modell ohnehin geladen
    }
    match ollama::running(&base).await {
        Some(names) if !names.contains(&model) => {}
        _ => return,
    }
    if LOADING.swap(true, Relaxed) {
        return;
    }
    // Ein Fehler ist kein Problem: Der nächste Durchlauf versucht es erneut.
    let _ = ollama::preload(&base, &model).await;
    LOADING.store(false, Relaxed);
}

pub fn start() {
    tokio::spawn(async {
        sleep_ms(3000).await;
        loop {
            ensure_loaded().await;
            sleep_ms(60_000).await;
        }
    });
}
