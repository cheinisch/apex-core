//! Anmeldung für Dashboard und Android-App. Ein Konto (Benutzername + Passwort) für die ganze Instanz.
//! Passwort: scrypt mit Salz, nur der Hash liegt in der Datenbank (Zeile `auth` in `settings`).
//! Sitzungen: zufälliger Token, nur sein SHA-256 liegt in der Datenbank (Zeile `authSessions`).
//! Dashboard bekommt den Token als HttpOnly-Cookie, die App sendet ihn als `Authorization: Bearer`.
//! Solange kein Konto angelegt ist, sind alle Routen außer `/auth/*` und `/healthz` gesperrt.

use crate::db;
use crate::re;
use crate::util::*;
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderValue};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use parking_lot::Mutex;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const COOKIE: &str = "apex_session";
const SESSION_DAYS: i64 = 30;
const TOUCH_EVERY_MS: i64 = 5 * 60 * 1000;
const LOGIN_WINDOW_MS: i64 = 15 * 60 * 1000;
const LOGIN_MAX_FAILS: u32 = 10;
const BAD_NAME: &str = "Benutzername: 3 bis 64 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich.";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    salt: String,
    hash: String,
    created_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: String,
    hash: String,
    client: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user_agent: Option<String>,
    created_at: String,
    expires_at: String,
    last_used: String,
}

/// Unlesbare Zeilen gelten als Fehler statt als „kein Konto“, sonst ließe sich ein neues Konto anlegen.
fn read_row<T: DeserializeOwned>(id: &str) -> Res<Option<T>> {
    Ok(match db::setting(id)? {
        Some(d) => Some(serde_json::from_str(&d)?),
        None => None,
    })
}
fn write_row(id: &str, v: &impl Serialize) -> Res<()> {
    db::set_setting(id, &serde_json::to_string(v)?)
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn sha256(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}
/// Parameter wie bei `crypto.scryptSync` in Node, damit bestehende Konten gültig bleiben.
fn scrypt(password: &str, salt: &str) -> String {
    let params = scrypt::Params::new(14, 8, 1, 32).expect("gültige Parameter");
    let mut out = [0u8; 64];
    scrypt::scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut out).expect("gültige Länge");
    hex(&out)
}
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn account() -> Res<Option<Account>> {
    read_row("auth")
}
pub fn account_exists() -> Res<bool> {
    Ok(db::setting("auth")?.is_some())
}

fn check_password_rules(p: &str) -> Res<()> {
    if (8..=200).contains(&len(p)) {
        Ok(())
    } else {
        fail("Passwort: 8 bis 200 Zeichen.")
    }
}
fn valid_username(u: &str) -> bool {
    re!(r"^[A-Za-z0-9._-]{3,64}$").is_match(u)
}
fn new_salt() -> String {
    hex(&rand::random::<[u8; 16]>())
}

pub fn create_account(username: &str, password: &str) -> Res<()> {
    if account_exists()? {
        return fail("Es gibt schon ein Konto.");
    }
    if !valid_username(username) {
        return fail(BAD_NAME);
    }
    check_password_rules(password)?;
    let salt = new_salt();
    let hash = scrypt(password, &salt);
    write_row("auth", &Account { username: username.into(), email: None, display_name: None, salt, hash, created_at: now_iso() })
}

pub fn verify_password(username: &str, password: &str) -> Res<bool> {
    let Some(acc) = account()? else { return Ok(false) };
    // Den Hash immer rechnen, damit die Antwortzeit nicht verrät, ob der Name stimmt.
    let hash_ok = same(&scrypt(password, &acc.salt), &acc.hash);
    Ok(same(username, &acc.username) && hash_ok)
}

fn sessions() -> Res<Vec<Session>> {
    let now = now_ms();
    let mut list: Vec<Session> = read_row("authSessions")?.unwrap_or_default();
    list.retain(|s| parse_date(&s.expires_at).is_some_and(|t| t > now));
    Ok(list)
}

/// Neue Sitzung anlegen; liefert den Klartext-Token (nur diesmal sichtbar) und den Ablauf.
pub fn create_session(client: &str, user_agent: Option<&str>) -> Res<(String, String)> {
    let token = URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>());
    let now = now_ms();
    let expires_at = iso(now + SESSION_DAYS * 86_400_000);
    let mut list = sessions()?;
    list.push(Session {
        id: uuid(),
        hash: sha256(&token),
        client: client.into(),
        user_agent: user_agent.map(|u| cut(u, 200).to_string()),
        created_at: iso(now),
        expires_at: expires_at.clone(),
        last_used: iso(now),
    });
    write_row("authSessions", &list)?;
    Ok((token, expires_at))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub client: String,
    pub user_agent: Option<String>,
    pub created_at: String,
    pub last_used: String,
    pub expires_at: String,
    pub current: bool,
}

/// Alle angemeldeten Geräte; `current` markiert die Sitzung dieser Anfrage. Ohne Hashes.
pub fn list_sessions(current: Option<&str>) -> Res<Vec<SessionInfo>> {
    let hash = current.map(sha256);
    let mut out: Vec<SessionInfo> = sessions()?
        .into_iter()
        .map(|s| SessionInfo {
            current: hash.as_ref() == Some(&s.hash),
            id: s.id,
            client: s.client,
            user_agent: s.user_agent,
            created_at: s.created_at,
            last_used: s.last_used,
            expires_at: s.expires_at,
        })
        .collect();
    out.sort_by(|a, b| b.current.cmp(&a.current).then_with(|| b.last_used.cmp(&a.last_used)));
    Ok(out)
}

/// Sitzung per ID beenden. Liefert `false`, wenn es sie nicht (mehr) gibt.
pub fn revoke_session_by_id(id: &str) -> Res<bool> {
    let mut list = sessions()?;
    let before = list.len();
    list.retain(|s| s.id != id);
    if list.len() == before {
        return Ok(false);
    }
    write_row("authSessions", &list)?;
    Ok(true)
}

/// `{username, email, displayName}` oder `None` ohne Konto.
pub fn account_info() -> Res<Option<Value>> {
    Ok(account()?.map(|a| json!({ "username": a.username, "email": a.email, "displayName": a.display_name })))
}
pub fn display_name() -> Option<String> {
    account().ok().flatten().and_then(|a| a.display_name)
}

/// Anzeigename des Kontos (z. B. „Christian Heinisch“). Er wird in der App und in Begrüßungen gezeigt,
/// der Anmeldename nicht. Leer = entfernen.
pub fn set_display_name(name: &str) -> Res<()> {
    let Some(mut acc) = account()? else { return fail("Kein Konto vorhanden") };
    let clean = squash(name);
    if len(&clean) > 64 {
        return fail("Anzeigename ist zu lang (höchstens 64 Zeichen).");
    }
    acc.display_name = (!clean.is_empty()).then_some(clean);
    write_row("auth", &acc)
}

pub const WRONG_PASSWORD: &str = "Das aktuelle Passwort stimmt nicht.";

/// Konto ändern. Jede Änderung braucht das aktuelle Passwort. Ändert sich das Passwort,
/// werden alle anderen Geräte abgemeldet (die aktuelle Sitzung bleibt).
pub fn update_account(username: Option<&str>, email: Option<&str>, current: &str, new: Option<&str>, token: Option<&str>) -> Res<()> {
    let Some(mut acc) = account()? else { return fail("Kein Konto vorhanden.") };
    if !verify_password(&acc.username, current)? {
        return fail(WRONG_PASSWORD);
    }
    if let Some(u) = username.filter(|u| *u != acc.username) {
        if !valid_username(u) {
            return fail(BAD_NAME);
        }
        acc.username = u.into();
    }
    if let Some(e) = email.map(str::trim) {
        if !e.is_empty() && (len(e) > 200 || !re!(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").is_match(e)) {
            return fail("E-Mail-Adresse ist ungültig.");
        }
        acc.email = (!e.is_empty()).then(|| e.to_string());
    }
    if let Some(p) = new {
        check_password_rules(p)?;
        acc.salt = new_salt();
        acc.hash = scrypt(p, &acc.salt);
    }
    write_row("auth", &acc)?;
    if new.is_some() {
        let keep = token.map(sha256);
        let mut list = sessions()?;
        list.retain(|s| Some(&s.hash) == keep.as_ref());
        write_row("authSessions", &list)?;
    }
    Ok(())
}

/// Prüft einen Token und verlängert seine Laufzeit (höchstens alle 5 Minuten geschrieben).
pub fn check_session(token: &str) -> Res<bool> {
    let hash = sha256(token);
    let mut list = sessions()?;
    let Some(s) = list.iter_mut().find(|s| s.hash == hash) else { return Ok(false) };
    let now = now_ms();
    if now - parse_date(&s.last_used).unwrap_or(0) > TOUCH_EVERY_MS {
        s.last_used = iso(now);
        s.expires_at = iso(now + SESSION_DAYS * 86_400_000);
        write_row("authSessions", &list)?;
    }
    Ok(true)
}

pub fn revoke_session(token: &str) -> Res<()> {
    let hash = sha256(token);
    let mut list = sessions()?;
    list.retain(|s| s.hash != hash);
    write_row("authSessions", &list)
}

/// API-Schlüssel für MCP-Clients (Zeile `mcpKeys` in `settings`, nur der SHA-256 liegt dort).
/// Sie gelten ausschließlich für `/mcp`.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpKey {
    pub id: String,
    pub name: String,
    hash: String,
    pub created_at: String,
}

pub fn mcp_keys() -> Res<Vec<McpKey>> {
    Ok(read_row("mcpKeys")?.unwrap_or_default())
}

/// Liefert den Klartext-Schlüssel, nur dieses eine Mal.
pub fn create_mcp_key(name: &str) -> Res<String> {
    let key = format!("apx_{}", URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>()));
    let mut list = mcp_keys()?;
    list.push(McpKey { id: uuid(), name: cut(name, 64).into(), hash: sha256(&key), created_at: now_iso() });
    write_row("mcpKeys", &list)?;
    Ok(key)
}

pub fn revoke_mcp_key(id: &str) -> Res<bool> {
    let mut list = mcp_keys()?;
    let before = list.len();
    list.retain(|k| k.id != id);
    write_row("mcpKeys", &list)?;
    Ok(list.len() != before)
}

fn check_mcp_key(h: &HeaderMap) -> Res<bool> {
    let Some(key) = head(h, header::AUTHORIZATION).strip_prefix("Bearer ") else { return Ok(false) };
    let hash = sha256(key.trim());
    Ok(mcp_keys()?.iter().any(|k| same(&k.hash, &hash)))
}

// Fehlversuche für das eine Konto: nach 10 Fehlern in 15 Minuten gesperrt (unabhängig von der Adresse,
// damit sich die Sperre nicht über gefälschte Herkunftsangaben umgehen lässt).
static FAILS: Mutex<Option<(u32, i64)>> = Mutex::new(None);

pub fn login_blocked() -> bool {
    let mut f = FAILS.lock();
    if f.is_some_and(|(_, since)| now_ms() - since > LOGIN_WINDOW_MS) {
        *f = None;
    }
    f.is_some_and(|(n, _)| n >= LOGIN_MAX_FAILS)
}
pub fn record_failure() {
    let mut f = FAILS.lock();
    *f = match *f {
        Some((n, since)) if now_ms() - since <= LOGIN_WINDOW_MS => Some((n + 1, since)),
        _ => Some((1, now_ms())),
    };
}
pub fn clear_failures() {
    *FAILS.lock() = None;
}

/// Konto aus APEX_ADMIN_USER / APEX_ADMIN_PASSWORD anlegen, falls noch keins existiert.
/// Wirkt nur beim ersten Start; spätere Änderungen an den Variablen ändern das Konto nicht.
pub fn bootstrap_from_env() -> Res<()> {
    let user = std::env::var("APEX_ADMIN_USER").unwrap_or_default().trim().to_string();
    let password = std::env::var("APEX_ADMIN_PASSWORD").unwrap_or_default();
    if user.is_empty() || password.is_empty() || account_exists()? {
        return Ok(());
    }
    match create_account(&user, &password) {
        Ok(()) => println!("Konto „{user}“ aus APEX_ADMIN_USER angelegt."),
        Err(e) => eprintln!("Konto aus der Umgebung nicht angelegt: {e}"),
    }
    Ok(())
}

fn head(h: &HeaderMap, name: impl header::AsHeaderName) -> &str {
    h.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}
pub fn is_bearer(h: &HeaderMap) -> bool {
    head(h, header::AUTHORIZATION).starts_with("Bearer ")
}

pub fn token_from(h: &HeaderMap) -> Option<String> {
    if let Some(t) = head(h, header::AUTHORIZATION).strip_prefix("Bearer ") {
        return Some(t.trim().to_string()).filter(|t| !t.is_empty());
    }
    let value = head(h, header::COOKIE).split(';').find_map(|p| p.trim().strip_prefix(COOKIE)?.strip_prefix('='))?;
    percent_encoding::percent_decode_str(value).decode_utf8().ok().map(|t| t.to_string()).filter(|t| !t.is_empty())
}

fn cookie(h: &HeaderMap, token: &str, max_age: i64) -> HeaderValue {
    let secure = if head(h, "x-forwarded-proto") == "https" { "; Secure" } else { "" };
    HeaderValue::from_str(&format!("{COOKIE}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}", enc(token))).expect("gültiges Cookie")
}
pub fn set_cookie(req: &HeaderMap, res: &mut Response, token: &str) {
    res.headers_mut().append(header::SET_COOKIE, cookie(req, token, SESSION_DAYS * 86_400));
}
pub fn clear_cookie(req: &HeaderMap, res: &mut Response) {
    res.headers_mut().append(header::SET_COOKIE, cookie(req, "", 0));
}

pub fn is_authenticated(h: &HeaderMap) -> Res<bool> {
    token_from(h).map_or(Ok(false), |t| check_session(&t))
}

/// Diese Pfade brauchen keine Anmeldung. Alles andere unter /auth/* (Konto, Geräte) ist geschützt.
const PUBLIC_PATHS: [&str; 5] = ["/healthz", "/auth/status", "/auth/setup", "/auth/login", "/auth/logout"];

/// Sperrt alles außer den öffentlichen Pfaden, solange nicht angemeldet.
pub async fn require_auth(req: Request, next: Next) -> Response {
    if PUBLIC_PATHS.contains(&req.uri().path()) {
        return next.run(req).await;
    }
    let headers = req.headers().clone();
    if req.uri().path() == "/mcp" {
        return match check_mcp_key(&headers) {
            Ok(true) => next.run(req).await,
            Ok(false) => reply(401, &json!({ "error": "API-Schlüssel erforderlich" })),
            Err(e) => ApiError::from(e).into_response(),
        };
    }
    let token = token_from(&headers);
    let checked = match &token {
        Some(t) => check_session(t),
        None => Ok(false),
    };
    match checked {
        Err(e) => ApiError::from(e).into_response(),
        Ok(false) => {
            let setup = !account_exists().unwrap_or(true);
            let error = if setup { "Einrichtung erforderlich" } else { "Anmeldung erforderlich" };
            reply(401, &json!({ "error": error, "setup": setup }))
        }
        Ok(true) => {
            let mut res = next.run(req).await;
            // Die Sitzung wurde gerade verlängert. Das Browser-Cookie läuft sonst mit dem Login ab, also mitziehen.
            // Die App (Bearer-Token) braucht kein Cookie. Setzt die Route selbst eines (Abmelden), gilt das der Route.
            if !is_bearer(&headers) && !res.headers().contains_key(header::SET_COOKIE) {
                set_cookie(&headers, &mut res, token.as_deref().unwrap_or(""));
            }
            res
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn scrypt_wie_node() {
        // node -e "console.log(require('crypto').scryptSync('passwort1','ab',64).toString('hex'))"
        assert_eq!(
            super::scrypt("passwort1", "ab"),
            concat!(
                "7d489336e03cf368031c33b9c847777d0d9f6c2e9a6ab3133c037a2d371203b8",
                "8c218f3a0618ca93a0c7efbcb30b3599f02b5ccc42ba1265b82e50fb946224d2"
            )
        );
    }
}
