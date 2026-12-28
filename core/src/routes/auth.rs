//! Konto, Anmeldung und angemeldete Geräte.

use crate::auth::*;
use crate::util::*;
use axum::extract::Path;
use axum::http::{header, HeaderMap};
use axum::routing::{delete, get, post};
use axum::Router;
use serde_json::{json, Value};

pub fn router() -> Router {
    Router::new()
        .route("/auth/status", get(status))
        .route("/auth/setup", post(setup))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/account", get(account).patch(change_account))
        .route("/auth/display-name", post(change_display_name))
        .route("/auth/password", post(change_password))
        .route("/auth/sessions/{id}", delete(end_session))
        .route("/auth/me", get(me))
}

/// Nicht leerer Text bis zur Höchstlänge.
fn field(b: &Value, key: &str, max: usize) -> Option<String> {
    b[key].as_str().filter(|s| !s.is_empty() && len(s) <= max).map(String::from)
}

async fn status(h: HeaderMap) -> Api {
    let info = account_info()?;
    ok(json!({ "configured": account_exists()?, "authenticated": is_authenticated(&h)?, "username": info.map(|i| i["username"].clone()) }))
}

/// Neue Sitzung: `client: "app"` bekommt den Token im Body, das Dashboard als Cookie.
fn signed_in(status: u16, h: &HeaderMap, b: &Value, username: &str) -> Api {
    let app = b["client"] == json!("app");
    let agent = h.get(header::USER_AGENT).and_then(|v| v.to_str().ok());
    let (token, expires) = create_session(if app { "app" } else { "web" }, agent)?;
    let mut body = json!({ "username": username, "expiresAt": expires });
    if app {
        body["token"] = json!(token);
    }
    let mut res = reply(status, &body);
    if !app {
        set_cookie(h, &mut res, &token);
    }
    Ok(res)
}

/// Ersteinrichtung: nur, solange noch kein Konto existiert.
async fn setup(h: HeaderMap, JsonBody(b): JsonBody) -> Api {
    let (Some(username), Some(password)) = (field(&b, "username", 64), field(&b, "password", 200)) else {
        return Err(bad(400, "Benutzername und Passwort sind erforderlich"));
    };
    if account_exists()? {
        return Err(bad(409, "Es gibt schon ein Konto"));
    }
    create_account(&username, &password).or_status(400)?;
    signed_in(201, &h, &b, &username)
}

fn check_blocked() -> Result<(), ApiError> {
    if login_blocked() {
        return Err(bad(429, "Zu viele Fehlversuche. Bitte später erneut versuchen."));
    }
    Ok(())
}

async fn login(h: HeaderMap, JsonBody(b): JsonBody) -> Api {
    check_blocked()?;
    if let (Some(username), Some(password)) = (field(&b, "username", 64), field(&b, "password", 200)) {
        if verify_password(&username, &password)? {
            clear_failures();
            return signed_in(200, &h, &b, &username);
        }
    }
    record_failure();
    Err(bad(401, "Benutzername oder Passwort falsch"))
}

async fn logout(h: HeaderMap) -> Api {
    if let Some(t) = token_from(&h) {
        revoke_session(&t)?;
    }
    let mut res = no_content()?;
    clear_cookie(&h, &mut res);
    Ok(res)
}

fn info() -> Result<Value, ApiError> {
    account_info()?.ok_or_else(|| bad(404, "Kein Konto vorhanden"))
}

/// Konto und angemeldete Geräte.
async fn account(h: HeaderMap) -> Api {
    let mut v = info()?;
    v["sessions"] = json!(list_sessions(token_from(&h).as_deref())?);
    ok(v)
}

/// Anzeigename des Kontos setzen. Ohne Passwort, weil nur der Anzeigename geändert wird.
async fn change_display_name(JsonBody(b): JsonBody) -> Api {
    let Some(name) = b["displayName"].as_str().filter(|n| len(n) <= 200) else { return Err(bad(400, "displayName ist ungültig")) };
    set_display_name(name).or_status(400)?;
    ok(info()?)
}

async fn change_account(h: HeaderMap, JsonBody(b): JsonBody) -> Api {
    let Some(current) = field(&b, "currentPassword", 200) else { return Err(bad(400, "Aktuelles Passwort ist erforderlich")) };
    let username = field(&b, "username", 64);
    if b.get("username").is_some() && username.is_none() {
        return Err(bad(400, "Benutzername ist ungültig"));
    }
    let email = b["email"].as_str();
    if b.get("email").is_some() && email.is_none() {
        return Err(bad(400, "E-Mail-Adresse ist ungültig"));
    }
    let new = field(&b, "newPassword", 200);
    if b.get("newPassword").is_some_and(|p| *p != json!("")) && new.is_none() {
        return Err(bad(400, "Neues Passwort ist ungültig"));
    }
    update_account(username.as_deref(), email, &current, new.as_deref(), token_from(&h).as_deref())
        .map_err(|e| bad(if e.0 == WRONG_PASSWORD { 401 } else { 400 }, e.0))?;
    ok(info()?)
}

/// Passwort ändern. POST statt PATCH, weil die Android-App kein PATCH senden kann.
/// Die aktuelle Sitzung bleibt, alle anderen Geräte werden abgemeldet.
async fn change_password(h: HeaderMap, JsonBody(b): JsonBody) -> Api {
    check_blocked()?;
    let (Some(current), Some(new)) = (field(&b, "currentPassword", 200), field(&b, "newPassword", 200)) else {
        return Err(bad(400, "Aktuelles und neues Passwort sind erforderlich"));
    };
    if let Err(e) = update_account(None, None, &current, Some(&new), token_from(&h).as_deref()) {
        if e.0 == WRONG_PASSWORD {
            record_failure();
            return Err(bad(401, e.0));
        }
        return Err(bad(400, e.0));
    }
    clear_failures();
    no_content()
}

/// Gerät abmelden; bei der eigenen Sitzung auch das Cookie löschen.
async fn end_session(h: HeaderMap, Path(id): Path<String>) -> Api {
    let own = list_sessions(token_from(&h).as_deref())?.iter().any(|s| s.id == id && s.current);
    if !revoke_session_by_id(&id)? {
        return Err(bad(404, "Gerät nicht gefunden"));
    }
    let mut res = no_content()?;
    if own {
        clear_cookie(&h, &mut res);
    }
    Ok(res)
}

/// Wer ist angemeldet? Für die App beim Start, um einen gespeicherten Token zu prüfen.
async fn me() -> Api {
    let v = info()?;
    ok(json!({ "username": v["username"], "email": v["email"] }))
}
