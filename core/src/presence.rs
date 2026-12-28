//! Anwesenheit der Web-Oberfläche: Das Dashboard meldet regelmäßig (`POST /presence`), ob ein Browser offen ist
//! und welches Gespräch dort gerade sichtbar ist. Der Core nutzt das, um Chat-Antworten nur dort zu melden, wo
//! sie niemand sieht (`chat_notify.rs`). Nur im Speicher; nach einem Neustart meldet sich das Dashboard von selbst neu.

use crate::util::now_ms;
use parking_lot::Mutex;
use std::collections::BTreeMap;

/// So lange gilt eine Meldung als frisch (Hintergrund-Tabs drosseln Zeitgeber auf etwa eine Minute).
const FRESH_MS: i64 = 90_000;

struct Client {
    seen: i64,
    /// Gespräch, das in diesem Browser geöffnet ist (auch bei Tab im Hintergrund).
    conversation: Option<String>,
}
static CLIENTS: Mutex<BTreeMap<String, Client>> = Mutex::new(BTreeMap::new());

fn any(check: impl Fn(&Client) -> bool) -> bool {
    let mut c = CLIENTS.lock();
    c.retain(|_, x| now_ms() - x.seen <= FRESH_MS);
    c.values().any(check)
}

pub fn report(client_id: &str, conversation: Option<&str>) {
    CLIENTS.lock().insert(client_id.into(), Client { seen: now_ms(), conversation: conversation.map(String::from) });
    any(|_| false); // alte Einträge entfernen
}

/// Browser hat sich verabschiedet (Tab geschlossen).
pub fn drop_client(client_id: &str) {
    CLIENTS.lock().remove(client_id);
}

/// Ist irgendwo ein Dashboard offen?
pub fn web_open() -> bool {
    any(|_| true)
}

/// Schaut gerade jemand im Dashboard auf dieses Gespräch?
pub fn web_viewing(conversation: &str) -> bool {
    any(|c| c.conversation.as_deref() == Some(conversation))
}
