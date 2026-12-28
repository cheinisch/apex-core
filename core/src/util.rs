//! Kleine Helfer: Fehlertyp, Antworten, JSON-Zugriffe und Zeitangaben.

use axum::body::Body;
use axum::extract::{FromRequest, Request};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Map, Value};

/// Fehler mit einer Meldung, die der Nutzer lesen darf.
#[derive(Debug, Clone)]
pub struct Fail(pub String);
pub type Res<T> = Result<T, Fail>;

pub fn fail<T>(msg: impl Into<String>) -> Res<T> {
    Err(Fail(msg.into()))
}

impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl From<rusqlite::Error> for Fail {
    fn from(e: rusqlite::Error) -> Self {
        Fail(format!("Datenbankfehler: {e}"))
    }
}
impl From<std::io::Error> for Fail {
    fn from(e: std::io::Error) -> Self {
        Fail(format!("Dateifehler: {e}"))
    }
}
impl From<serde_json::Error> for Fail {
    fn from(e: serde_json::Error) -> Self {
        Fail(format!("ungültiges JSON: {e}"))
    }
}
impl From<reqwest::Error> for Fail {
    /// Ohne Adresse: Sie kann Zugangsdaten enthalten (Telegram-Token im Pfad).
    fn from(e: reqwest::Error) -> Self {
        Fail(if e.is_timeout() {
            "Zeitüberschreitung".into()
        } else if e.is_connect() {
            "keine Verbindung".into()
        } else if e.is_decode() {
            "unlesbare Antwort".into()
        } else {
            e.without_url().to_string()
        })
    }
}

/// Fehlerantwort einer Route: Status und JSON-Body (`{error}`).
pub struct ApiError(pub u16, pub Value);
pub type Api = Result<Response, ApiError>;

pub fn bad(status: u16, msg: impl Into<String>) -> ApiError {
    ApiError(status, json!({ "error": msg.into() }))
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        reply(self.0, &self.1)
    }
}
impl From<Fail> for ApiError {
    fn from(e: Fail) -> Self {
        eprintln!("Interner Fehler: {e}");
        bad(500, "Interner Fehler")
    }
}
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        Fail::from(e).into()
    }
}

/// Macht aus einem Fehlschlag eine Antwort mit diesem Status und der Fehlermeldung.
pub trait OrStatus<T> {
    fn or_status(self, status: u16) -> Result<T, ApiError>;
}
impl<T> OrStatus<T> for Res<T> {
    fn or_status(self, status: u16) -> Result<T, ApiError> {
        self.map_err(|e| bad(status, e.0))
    }
}

pub fn reply(status: u16, v: &impl Serialize) -> Response {
    raw_json(status, serde_json::to_string(v).unwrap_or_else(|_| "null".into()))
}
pub fn raw_json(status: u16, text: String) -> Response {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(Body::from(text))
        .expect("gültige Antwort")
}
pub fn ok(v: impl Serialize) -> Api {
    Ok(reply(200, &v))
}
pub fn created(v: impl Serialize) -> Api {
    Ok(reply(201, &v))
}
pub fn no_content() -> Api {
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Größte JSON-Anfrage.
const BODY_LIMIT: usize = 1024 * 1024;

/// JSON-Body der Anfrage. Ohne Body oder mit anderem Inhaltstyp ein leeres Objekt; kaputtes JSON gibt 400.
pub struct JsonBody(pub Value);

impl<S: Send + Sync> FromRequest<S> for JsonBody {
    type Rejection = ApiError;
    async fn from_request(req: Request, _: &S) -> Result<Self, ApiError> {
        let is_json = req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json"));
        if !is_json {
            return Ok(JsonBody(json!({})));
        }
        let bytes = axum::body::to_bytes(req.into_body(), BODY_LIMIT).await.map_err(|_| bad(413, "Anfrage ist zu groß"))?;
        if bytes.iter().all(u8::is_ascii_whitespace) {
            return Ok(JsonBody(json!({})));
        }
        match parse_json(&bytes) {
            Ok(v) if v.is_object() || v.is_array() => Ok(JsonBody(v)),
            _ => Err(bad(400, "Ungültiges JSON")),
        }
    }
}

// --- JSON ---------------------------------------------------------------------------------------

/// Liest JSON und schreibt ganze Zahlen ohne Nachkommastelle (`21.0` → `21`), wie es die Clients gewohnt sind.
pub fn parse_json(bytes: &[u8]) -> Res<Value> {
    let mut v: Value = serde_json::from_slice(bytes)?;
    tidy_numbers(&mut v);
    Ok(v)
}

fn tidy_numbers(v: &mut Value) {
    match v {
        Value::Number(n) if n.is_f64() => *v = num(n.as_f64().unwrap_or(0.0)),
        Value::Array(a) => a.iter_mut().for_each(tidy_numbers),
        Value::Object(o) => o.values_mut().for_each(tidy_numbers),
        _ => {}
    }
}

/// Zahl als JSON, ganze Werte ohne Nachkommastelle.
pub fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9_007_199_254_740_992.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

/// Text eines Feldes, sonst leer; ohne Leerraum am Rand.
pub fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or("").trim().to_string()
}

/// Feld einfügen, wenn es einen Wert gibt.
pub fn set_opt(m: &mut Map<String, Value>, key: &str, v: Option<impl Into<Value>>) {
    if let Some(v) = v {
        m.insert(key.into(), v.into());
    }
}

/// Objekt aus `json!`.
pub fn obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// Zahl aus Text; leer = 0, sonst `None` bei Unlesbarem.
pub fn number_of(s: &str) -> Option<f64> {
    let s = s.trim();
    if s.is_empty() {
        return Some(0.0);
    }
    // „inf“ und „nan“ sind hier keine Zahlen.
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// Zahl aus einem JSON-Wert (Zahl oder Zahl als Text); fehlt der Wert oder ist er `null`, `None`.
pub fn to_num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => number_of(s),
        _ => None,
    }
}

/// Werkzeug-Argument als Text (Modelle liefern gelegentlich Zahlen statt Text).
pub fn arg(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::Null => String::new(),
        Value::String(s) => s.trim().to_string(),
        other => other.to_string(),
    }
}

pub fn strings(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

// --- Text ---------------------------------------------------------------------------------------

/// Textlänge, wie Dashboard und App sie zählen (UTF-16).
pub fn len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Die ersten `max` Zeichen (gezählt wie `len`), ohne ein Zeichen zu zerteilen.
pub fn cut(s: &str, max: usize) -> &str {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        n += c.len_utf16();
        if n > max {
            return &s[..i];
        }
    }
    s
}

/// Leerraum zu einzelnen Leerzeichen zusammenfassen.
pub fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Übersetzt `\b`, `\w` und `\d` in ihre ASCII-Bedeutung; die Muster stammen aus dem früheren TypeScript-Core.
pub fn rx(pattern: &str) -> Regex {
    let p = pattern.replace(r"\b", r"(?-u:\b)").replace(r"\w", "[0-9A-Za-z_]").replace(r"\d", "[0-9]");
    Regex::new(&p).expect("gültiger Ausdruck")
}

/// Regulärer Ausdruck, einmal übersetzt.
#[macro_export]
macro_rules! re {
    ($p:expr) => {{
        static R: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| $crate::util::rx($p));
        &*R
    }};
}

const COMPONENT: &AsciiSet =
    &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');

pub fn enc(s: &str) -> String {
    utf8_percent_encode(s, COMPONENT).to_string()
}

pub fn query_string(pairs: &[(&str, String)]) -> String {
    form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs).finish()
}

/// Kennung aus Buchstaben, Ziffern und Bindestrich (kommt in Dateinamen vor).
pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Getrimmter Text eines Feldes, höchstens `max` Zeichen; `None`, wenn leer oder kein Text.
pub fn clean_name(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?.trim();
    (!s.is_empty()).then(|| cut(s, max).to_string())
}

/// Nur http(s), ohne Fragment. `None`, wenn keine brauchbare Adresse.
pub fn clean_url(v: Option<&str>) -> Option<String> {
    let mut u = url::Url::parse(v?.trim()).ok()?;
    if !matches!(u.scheme(), "http" | "https") {
        return None;
    }
    u.set_fragment(None);
    Some(cut(u.as_str(), 2000).to_string())
}

// --- Zeit ---------------------------------------------------------------------------------------

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}
pub fn iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms).single().unwrap_or_default().to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub fn now_iso() -> String {
    iso(now_ms())
}

/// Zeitpunkt aus ISO-Text in Millisekunden. Nur Datum = UTC, ohne Zeitzone = Ortszeit des Servers.
pub fn parse_date(s: &str) -> Option<i64> {
    let s = s.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        return Some(d.timestamp_millis());
    }
    for f in ["%Y-%m-%dT%H:%M:%S%.f%#z", "%Y-%m-%dT%H:%M%#z", "%Y-%m-%d %H:%M:%S%.f%#z", "%Y-%m-%d %H:%M%#z"] {
        if let Ok(d) = DateTime::parse_from_str(s, f) {
            return Some(d.timestamp_millis());
        }
    }
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis());
    }
    for f in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M"] {
        if let Ok(d) = NaiveDateTime::parse_from_str(s, f) {
            return Local.from_local_datetime(&d).earliest().map(|d| d.timestamp_millis());
        }
    }
    None
}

pub async fn sleep_ms(ms: u64) {
    tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schneidet_nach_utf16_ohne_zeichen_zu_zerteilen() {
        assert_eq!(len("a📨b"), 4);
        assert_eq!(cut("a📨b", 2), "a");
        assert_eq!(cut("a📨b", 3), "a📨");
        assert_eq!(cut("äöü", 2), "äö");
    }

    #[test]
    fn ganze_zahlen_ohne_nachkommastelle() {
        assert_eq!(parse_json(br#"{"a":21.0,"b":[0.1]}"#).unwrap().to_string(), r#"{"a":21,"b":[0.1]}"#);
    }

    #[test]
    fn liest_zeitangaben() {
        let want = Some(1_767_258_000_000);
        for s in ["2026-01-01T09:00:00Z", "2026-01-01T10:00:00+01:00", "2026-01-01T10:00+01:00", "2026-01-01T10:00:00+0100"] {
            assert_eq!(parse_date(s), want, "{s}");
        }
        assert_eq!(parse_date("morgen"), None);
    }
}
