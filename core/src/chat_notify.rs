//! Meldung zu einer fertigen Chat-Antwort, damit sie nicht unbemerkt bleibt:
//!  - Ist ein Browser offen: Meldung in der Web-Oberfläche, aber nur, wenn dort nicht gerade genau dieses Gespräch
//!    geöffnet ist.
//!  - Ist kein Browser offen: Meldung an die App (Liste und Push). Folgt die App der Antwort gerade selbst
//!    (offener Stream), entfällt sie.

use crate::comm::{deliver, Message};
use crate::presence::{web_open, web_viewing};
use crate::settings_store::assistant_name;
use crate::util::{cut, squash, Res};
use crate::{db, re};

pub async fn notify_chat_reply(conversation: &str, answer: &str, app_watching: bool) -> Res<()> {
    let open = web_open();
    if if open { web_viewing(conversation) } else { app_watching } {
        return Ok(());
    }
    let topic: String = db::row("SELECT title FROM conversations WHERE id = ?", [conversation], |r| r.get(0))?.unwrap_or_default();
    let title = match topic.trim() {
        "" => assistant_name(),
        t => format!("{}: {t}", assistant_name()),
    };
    // Codeblöcke (auch Wetter- und Aktienkarten) gehören nicht in eine Kurzmeldung.
    let plain = squash(&re!(r"```[\s\S]*?```").replace_all(answer, " "));
    let text = if plain.is_empty() { "Neue Antwort" } else { cut(&plain, 200) };
    let channel = if open { "web" } else { "app" };
    deliver(Message { channels: Some(vec![channel.into()]), kind: "chat", conversation: Some(conversation), ..Message::new(&title, text) }).await?;
    Ok(())
}
