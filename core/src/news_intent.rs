//! Erkennt Chat-Nachrichten, die eindeutig nach aktuellen Nachrichten fragen oder einen Artikel lesen lassen wollen.
//! Kleine lokale Modelle rufen `ask_news_agent` oft nicht auf; deshalb schickt `routes/chat.rs` solche Fragen direkt an
//! den News-Agenten und gibt seine Antwort unverändert aus (wie beim Supervisor „festgelegt“, siehe AGENTS.md).
//! Bewusst eng gefasst: lieber das Modell entscheiden lassen als eine Frage fälschlich abfangen.
//! Abschaltbar mit `settings.newsShortcut = false`.

use crate::re;
use crate::util::len;

/// „Nachricht an …“, „schreib/sende/schick eine Nachricht“: Nachrichten im Sinne von Mitteilungen, nicht News.
fn is_messaging(t: &str) -> bool {
    re!(r"(?i)\bnachrichten?\s+(an|für|von)\b|\b(schreib|send|schick|verfass|entwirf|lösch|lies|les|beantworte)\w*\s+(\w+\s+){0,2}nachricht")
        .is_match(t)
}
fn has_url(t: &str) -> bool {
    re!(r"(?i)https?://\S+").is_match(t)
}

pub fn is_news_question(text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() || len(t) > 300 || is_messaging(t) {
        return false;
    }
    let asks = re!(r"(?i)\b(was|gibt|zeig|nenn|fass|überblick|neu|neues|neueste|heute|stunde|aktuell\w*|lage|top)\b");
    if re!(r"(?i)\b(nachrichten|news|schlagzeilen|neuigkeiten|nachrichtenlage)\b").is_match(t) && (asks.is_match(t) || len(t) <= 40) {
        return true;
    }
    let happened = re!(r"(?i)\bwas\s+(ist|gibt\s+es|gibt'?s|war|geschah)\b[^?.!]*\b(passiert|neues)\b");
    if happened.is_match(t) && re!(r"(?i)\b(letzte\w*|heute|gerade|aktuell\w*|stunde|welt|tag\w*)\b").is_match(t) {
        return true;
    }
    has_url(t) && re!(r"(?i)\b(artikel|lies|lesen|zusammen\w*|fass)\b").is_match(t)
}

/// Links einer früheren Antwort, ohne Doppelte und ohne Satzzeichen am Ende (höchstens 8).
fn links_of(text: &str) -> Vec<&str> {
    let mut out = vec![];
    for m in re!(r#"(?i)https?://[^\s)\]>"']+"#).find_iter(text) {
        let url = m.as_str().trim_end_matches(['.', ',', ';', ':', '!', '?', '*', '_']);
        if !out.contains(&url) {
            out.push(url);
        }
    }
    out.truncate(8);
    out
}

/// Folgefrage nach einer Nachrichtenliste („fasse alles zusammen“, „lies die Artikel“): Enthielt die letzte Antwort von Apex
/// mindestens drei Links, ist das eine Zusammenfassung dieser Meldungen. Liefert den Auftrag für den News-Agenten
/// oder `None`, wenn es keine solche Folgefrage ist. Wer selbst einen Link mitschickt, wird von `is_news_question` bedient.
pub fn news_follow_up(text: &str, previous: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() || len(t) > 120 || is_messaging(t) || has_url(t) {
        return None;
    }
    if !re!(r"(?i)\b(zusammen\w*|fass\w*|lies|lesen|artikel|genauer|details?|mehr\s+dazu|alles|alle)\b").is_match(t) {
        return None;
    }
    let links = links_of(previous);
    (links.len() >= 3).then(|| {
        format!(
            "Fasse diese Meldungen zusammen. Öffne alle Links in einem einzigen Aufruf mit read_articles und schreibe zu jeder Meldung zwei bis drei Sätze:\n{}",
            links.join("\n")
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn erkennt_nachrichtenfragen() {
        for t in ["Was für aktuelle Nachrichten gibt es?", "Was ist in der letzten Stunde passiert?", "News", "lies https://example.org/a"] {
            assert!(is_news_question(t), "{t}");
        }
        for t in ["Schreib eine Nachricht an Tom", "Nachricht an Tom: bin da", "Wie ist das Wetter?", ""] {
            assert!(!is_news_question(t), "{t}");
        }
    }

    #[test]
    fn folgefrage_braucht_drei_links() {
        let list = "(https://a.de/1) (https://a.de/2). https://a.de/3, https://a.de/3";
        assert!(news_follow_up("fasse alles zusammen", list).unwrap().ends_with("https://a.de/1\nhttps://a.de/2\nhttps://a.de/3"));
        assert!(news_follow_up("fasse alles zusammen", "https://a.de/1").is_none());
    }
}
