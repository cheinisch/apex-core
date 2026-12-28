//! Kurze, zufällige Begrüßungen und Verabschiedungen, abhängig von der Tageszeit in der Zeitzone des Nutzers.
//! Vorbild: rabbit-ai (`rabbit_ai/salutations.py`). Kein Modellaufruf, kein Remote-Dienst – der Endpunkt bleibt
//! schnell und vorhersagbar. Die Wortlisten sind bewusst kurz gehalten und müssen nicht mit rabbit-ai übereinstimmen.

use crate::timezone::{day_name, local, weekday};
use crate::util::{cut, now_ms, squash};
use chrono::Timelike;
use chrono_tz::Tz;
use rand::seq::IndexedRandom;
use serde_json::{json, Value};

const GREETING_NORMAL: &[&str] = &[
    "Hallo",
    "Hey",
    "Schön, dass du da bist",
    "Willkommen zurück",
    "Da bist du ja",
    "Freut mich, dich zu sehen",
    "Moin",
    "Na, was gibt’s Neues",
    "Schön, dass wir uns wiedersehen",
];
const FAREWELL_NORMAL: &[&str] = &[
    "Bis bald",
    "Mach’s gut",
    "Wir hören uns",
    "Bis zum nächsten Mal",
    "Lass es dir gutgehen",
    "Pass auf dich auf",
    "Tschüss",
    "Bis später",
    "Komm gut durch den Tag",
];
const QUESTION_PHRASES: &[&str] = &[
    "Noch wach",
    "Na, schon wach",
    "Früh auf den Beinen",
    "Wie läuft dein Tag",
    "Wie läuft dein Nachmittag",
    "Na, wie war dein Tag",
    "Nachtschwärmer unterwegs",
    "Mondscheingeflüster",
];
fn greeting_time(period: &str) -> &'static [&'static str] {
    match period {
        "morning" => &[
            "Guten Morgen",
            "Morgenstund hat Gold im Mund",
            "Früh auf den Beinen",
            "Auf in einen neuen Tag",
            "Na, schon wach",
            "Bereit für den Tag",
            "Die Sonne sagt Hallo",
            "Einen wunderbaren Morgen",
            "Aufgewacht, die Welt wartet",
        ],
        "midday" => &[
            "Mahlzeit",
            "Guten Tag",
            "Hallo zur Mittagszeit",
            "Zeit für eine kleine Pause",
            "Halbzeit für heute",
            "Wie läuft dein Tag",
            "Sonnige Mittagsgrüße",
        ],
        "afternoon" => &[
            "Guten Tag",
            "Schönen Nachmittag",
            "Hallo am Nachmittag",
            "Wie läuft dein Nachmittag",
            "Bereit für die nächste Runde",
            "Ein freundliches Hallo",
            "Der Tag ist noch jung",
        ],
        "evening" => &[
            "Guten Abend",
            "Einen schönen Abend",
            "Der Abend gehört dir",
            "Willkommen im Feierabend",
            "Abendsonne und gute Laune",
            "Na, wie war dein Tag",
            "Zeit zum Durchatmen",
            "Ein Abendgruß für dich",
            "Die Sterne warten schon",
        ],
        _ => &[
            "Mondscheingeflüster",
            "Noch wach",
            "Ein Gruß aus der Nacht",
            "Die Sterne sagen Hallo",
            "Nachtschwärmer unterwegs",
            "Hallo im Sternenlicht",
            "Mitternachtsgedanken",
            "Schlaflos unter Sternen",
            "Psst, die Nacht hört zu",
            "Nachtmodus aktiviert",
            "Ein leises Hallo aus der Nacht",
        ],
    }
}
fn farewell_time(period: &str) -> &'static [&'static str] {
    match period {
        "morning" => &[
            "Hab einen guten Start in den Tag",
            "Bis später und einen schönen Morgen",
            "Komm gut in den Tag",
            "Viel Energie für heute",
            "Lass dir den Morgen nicht vermiesen",
        ],
        "midday" => &[
            "Guten Appetit, falls du gleich isst",
            "Genieß deine Mittagspause",
            "Bis später am Tag",
            "Lass dir den Nachmittag gutgehen",
            "Eine entspannte Pause für dich",
        ],
        "afternoon" => &[
            "Hab noch einen schönen Nachmittag",
            "Bis später",
            "Komm gut durch den Rest des Tages",
            "Genieß die letzten Sonnenstunden",
            "Mach dir einen entspannten Nachmittag",
        ],
        "evening" => &[
            "Hab einen entspannten Abend",
            "Genieß deinen Feierabend",
            "Komm gut zur Ruhe",
            "Einen gemütlichen Abend noch",
            "Bis morgen und einen schönen Abend",
            "Lass den Tag schön ausklingen",
        ],
        _ => &[
            "Schlaf gut",
            "Träum was Schönes",
            "Bis zum nächsten Sternenfunkeln",
            "Die Sterne passen auf dich auf",
            "Gute Nacht",
            "Mondlicht begleitet dich",
            "Bis morgen, Nachtschwärmer",
            "Lass die Nacht ruhig werden",
            "Der Mond sagt bis bald",
        ],
    }
}

fn period_for_hour(hour: u32) -> &'static str {
    match hour {
        5..=10 => "morning",
        11..=13 => "midday",
        14..=17 => "afternoon",
        18..=22 => "evening",
        _ => "night",
    }
}

/// Begrüßungen, die nur an bestimmten Wochentagen oder Tageszeiten passen (aus rabbit-ai).
fn weekday_greetings(period: &str, weekday: usize) -> Vec<String> {
    let day = day_name(weekday);
    let list: &[&str] = match (period, weekday) {
        ("morning", 5..) => return vec![format!("Guten Morgen. Einen schönen {day}"), format!("Einen schönen {day}morgen")],
        ("morning", 4) => &["Guten Morgen", "Guten Morgen. Einen guten Start in den Freitag"],
        ("morning", _) => &["Guten Morgen", "Guten Morgen. Ich bin bereit"],
        ("afternoon", 6) => &["Schönen Sonntag"],
        ("evening", 6) => &["Einen schönen Sonntagabend"],
        ("night", _) => &[
            "Gute Nacht. Bist du noch wach?",
            "Gute Nacht. Noch so spät wach?",
            "Hallo. Noch wach?",
            "Guten Abend. Ganz schön spät",
            "Gute Nacht. Was kann ich noch für dich tun?",
        ],
        _ => &[],
    };
    list.iter().map(|s| s.to_string()).collect()
}

/// Alle passenden Wendungen. Am Wochenende morgens gelten nur die Wochenend-Varianten.
fn pool(kind: &str, style: &str, period: &str, weekday: usize) -> Vec<String> {
    let own = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    match (kind, style) {
        ("farewell", "normal") => own(FAREWELL_NORMAL),
        ("farewell", _) => own(farewell_time(period)),
        (_, "normal") => own(GREETING_NORMAL),
        _ if period == "morning" && weekday >= 5 => weekday_greetings(period, weekday),
        _ => [own(greeting_time(period)), weekday_greetings(period, weekday)].concat(),
    }
}

fn phrase_with_name(phrase: &str, name: &str) -> String {
    let question = phrase.ends_with('?') || QUESTION_PHRASES.contains(&phrase);
    // Vorhandene Satzzeichen weglassen, damit der Name vor dem Schlusszeichen steht.
    let bare = phrase.trim_end_matches(['.', '!', '?']);
    let name = if name.is_empty() { String::new() } else { format!(", {name}") };
    format!("{bare}{name}{}", if question { '?' } else { '!' })
}

/// `Salutation`: `kind` ist `greeting` oder `farewell`, `style` ist `time` oder `normal`.
pub fn render(kind: &str, style: &str, tz: Tz, tz_name: &str, name: Option<&str>) -> Value {
    let now = local(now_ms(), tz);
    let period = period_for_hour(now.hour());
    let phrases = pool(kind, style, period, weekday(&now));
    let phrase = phrases.choose(&mut rand::rng()).map_or("Hallo", String::as_str);
    let name = squash(name.unwrap_or(""));
    let name = cut(&name, 64);
    json!({
        "text": phrase_with_name(phrase, name),
        "name": if name.is_empty() { None } else { Some(name) },
        "kind": kind,
        "style": style,
        "period": period,
        "timezone": tz_name,
        "localTime": now.format("%Y-%m-%dT%H:%M:%S").to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn satzzeichen_und_name() {
        assert_eq!(phrase_with_name("Noch wach", "Chris"), "Noch wach, Chris?");
        assert_eq!(phrase_with_name("Hallo. Noch wach?", ""), "Hallo. Noch wach?");
        assert_eq!(phrase_with_name("Guten Morgen", "Chris"), "Guten Morgen, Chris!");
    }

    #[test]
    fn wochenende() {
        assert_eq!(pool("greeting", "time", "morning", 5), ["Guten Morgen. Einen schönen Samstag", "Einen schönen Samstagmorgen"]);
        assert!(!pool("farewell", "time", "midday", 2).is_empty());
    }
}
