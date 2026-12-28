//! Zeitzone des Nutzers (Einstellung `timezone`, IANA-Name wie Europe/Berlin) und deutsche Zeitangaben.
//! Ungültige oder fehlende Werte fallen auf Europe/Berlin zurück.

use crate::settings_store;
use crate::util::now_ms;
use chrono::{DateTime, Datelike, NaiveDate, TimeZone, Timelike, Utc};
use chrono_tz::Tz;

const DEFAULT: Tz = Tz::Europe__Berlin;
const DAYS: [&str; 7] = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const MONTHS: [&str; 12] = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

pub fn parse(tz: &str) -> Option<Tz> {
    Tz::from_str_insensitive(tz).ok()
}

/// Name der Zeitzone, wie er in den Einstellungen steht.
pub fn app_timezone() -> String {
    let s = settings_store::read();
    s["timezone"].as_str().filter(|t| parse(t).is_some()).unwrap_or(DEFAULT.name()).to_string()
}
pub fn app_tz() -> Tz {
    parse(&app_timezone()).unwrap_or(DEFAULT)
}

pub fn local(ms: i64, tz: Tz) -> DateTime<Tz> {
    Utc.timestamp_millis_opt(ms).single().unwrap_or_default().with_timezone(&tz)
}
pub fn weekday(d: &impl Datelike) -> usize {
    d.weekday().num_days_from_monday() as usize
}
pub fn day_name(weekday: usize) -> &'static str {
    DAYS[weekday]
}

/// Heutiger Kalendertag in der Zeitzone, um `offset` Tage (je 24 Stunden) verschoben.
pub fn day_iso(tz: Tz, offset: i64) -> String {
    local(now_ms() + offset * 86_400_000, tz).format("%Y-%m-%d").to_string()
}

/// „Montag, 28. Dezember 2026 um 16:42“
pub fn long_de(ms: i64, tz: Tz) -> String {
    let d = local(ms, tz);
    let month = MONTHS[d.month0() as usize];
    format!("{}, {}. {month} {} um {:02}:{:02}", DAYS[weekday(&d)], d.day(), d.year(), d.hour(), d.minute())
}

/// „28.12.26, 16:42“
pub fn short_de(ms: i64, tz: Tz) -> String {
    local(ms, tz).format("%d.%m.%y, %H:%M").to_string()
}

/// Zeitpunkt für Datum und Uhrzeit in der Zeitzone; eine Stunde, die es wegen der Zeitumstellung nicht gibt, rückt vor.
pub fn zoned_to_utc(day: NaiveDate, hour: u32, minute: u32, tz: Tz) -> Option<i64> {
    let naive = day.and_hms_opt(hour, minute, 0)?;
    tz.from_local_datetime(&naive)
        .earliest()
        .or_else(|| tz.from_local_datetime(&(naive + chrono::Duration::hours(1))).earliest())
        .map(|d| d.timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deutsche_zeitangaben() {
        let ms = 1_798_472_520_000; // 2026-12-28T15:42:00Z
        assert_eq!(long_de(ms, DEFAULT), "Montag, 28. Dezember 2026 um 16:42");
        assert_eq!(short_de(ms, DEFAULT), "28.12.26, 16:42");
    }

    #[test]
    fn zeitumstellung() {
        let d = |m, d| NaiveDate::from_ymd_opt(2026, m, d).unwrap();
        assert_eq!(crate::util::iso(zoned_to_utc(d(1, 5), 9, 0, DEFAULT).unwrap()), "2026-01-05T08:00:00.000Z");
        assert_eq!(crate::util::iso(zoned_to_utc(d(7, 5), 9, 0, DEFAULT).unwrap()), "2026-07-05T07:00:00.000Z");
        assert_eq!(crate::util::iso(zoned_to_utc(d(3, 29), 2, 30, DEFAULT).unwrap()), "2026-03-29T01:30:00.000Z");
    }
}
