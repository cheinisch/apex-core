//! Push für die Android-App über Firebase Cloud Messaging (HTTP v1), ohne Firebase-SDK:
//! Der Schlüssel (Service-Account-JSON aus der Firebase-Konsole) wird im Dashboard eingegeben und liegt wie die
//! Postfach-Zugangsdaten verschlüsselt (AES-256-GCM, `APEX_SECRET_KEY`) in der Zeile `push` der Tabelle `settings`.
//! `GET /settings` liefert sie nicht aus. Aus dem Schlüssel signiert der Core ein JWT (RS256), tauscht es bei Google
//! gegen ein kurzlebiges Zugriffstoken und ruft damit `messages:send` je Gerät auf.
//! Geräte-Tokens meldet die App selbst an (`POST /push/devices`) und werden mit der Sitzung verknüpft: endet die
//! Sitzung, verschwindet das Token vor dem nächsten Versand.

use crate::auth::list_sessions;
use crate::db;
use crate::http::{body_json, secs, HTTP};
use crate::re;
use crate::secret_box::{decrypt, encrypt, key_missing};
use crate::util::*;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use parking_lot::Mutex;
use ring::rand::SystemRandom;
use ring::signature::{RsaKeyPair, RSA_PKCS1_SHA256};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const SCOPE: &str = "https://www.googleapis.com/auth/firebase.messaging";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const TIMEOUT_S: u64 = 15;
/// Name des Benachrichtigungskanals in der App (siehe `Push.kt`); beides muss übereinstimmen.
const ANDROID_CHANNEL_ID: &str = "apex_default";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
}

#[derive(Clone, Default, Serialize)]
pub struct PushResult {
    pub sent: usize,
    pub failed: usize,
    /// Warum nichts versendet wurde (nicht verbunden, kein Gerät).
    pub skipped: Option<String>,
    pub error: Option<String>,
}

fn read_account() -> Option<ServiceAccount> {
    let raw = db::setting("push").ok()??;
    let a: ServiceAccount = serde_json::from_str(&decrypt(&raw).ok()?).ok()?;
    (!a.project_id.is_empty() && !a.client_email.is_empty() && !a.private_key.is_empty()).then_some(a)
}

/// Entfernt Geräte, deren Sitzung beendet oder abgelaufen ist.
fn prune_tokens() -> Res<()> {
    let active = list_sessions(None)?;
    for (token, session) in
        db::rows("SELECT token, session_id FROM push_tokens", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?
    {
        if session.is_some_and(|s| !s.is_empty() && !active.iter().any(|a| a.id == s)) {
            unregister_device(&token)?;
        }
    }
    Ok(())
}

fn device_tokens() -> Res<Vec<String>> {
    prune_tokens()?;
    db::rows("SELECT token FROM push_tokens ORDER BY updated_at DESC", [], |r| r.get(0))
}

/// `{configured, keyMissing, projectId, clientEmail, devices}` – ohne Schlüssel.
pub fn status() -> Res<Value> {
    let a = read_account();
    Ok(json!({
        "configured": a.is_some(),
        "keyMissing": key_missing(),
        "projectId": a.as_ref().map(|a| &a.project_id),
        "clientEmail": a.as_ref().map(|a| &a.client_email),
        "devices": device_tokens()?.len(),
    }))
}

/// Privater Schlüssel aus dem PEM-Text (PKCS#8, wie ihn Firebase ausliefert).
fn key_pair(pem: &str) -> Res<RsaKeyPair> {
    let unreadable = || Fail("private_key lässt sich nicht lesen.".into());
    let body = pem.split("-----BEGIN PRIVATE KEY-----").nth(1).and_then(|p| p.split("-----END").next()).ok_or_else(unreadable)?;
    let der = STANDARD.decode(body.split_whitespace().collect::<String>()).map_err(|_| unreadable())?;
    RsaKeyPair::from_pkcs8(&der).map_err(|_| unreadable())
}

/// Liest die Service-Account-JSON (Text oder schon geparstes Objekt) und prüft die Pflichtfelder.
pub fn parse_service_account(input: &Value) -> Res<ServiceAccount> {
    let parsed;
    let o = match input {
        Value::String(s) => {
            parsed = serde_json::from_str::<Value>(s)
                .map_err(|_| Fail("Das ist keine gültige JSON-Datei. Bitte den vollständigen Inhalt der Schlüsseldatei einfügen.".into()))?;
            &parsed
        }
        v => v,
    };
    if !o.is_object() {
        return fail("Der Schlüssel fehlt.");
    }
    if o["type"] != json!("service_account") {
        return fail("Das ist kein Service-Account-Schlüssel (Feld „type“ muss „service_account“ sein).");
    }
    let a = ServiceAccount {
        project_id: text(o, "project_id"),
        client_email: text(o, "client_email"),
        private_key: o["private_key"].as_str().unwrap_or("").into(),
    };
    if a.project_id.is_empty() || a.client_email.is_empty() || a.private_key.is_empty() {
        return fail("Im Schlüssel fehlen project_id, client_email oder private_key.");
    }
    if !a.private_key.contains("BEGIN PRIVATE KEY") {
        return fail("private_key ist kein gültiger privater Schlüssel.");
    }
    key_pair(&a.private_key)?;
    Ok(a)
}

/// Signiertes JWT (RS256) für den Token-Tausch.
fn signed_jwt(a: &ServiceAccount, now: i64) -> Res<String> {
    let part = |v: Value| URL_SAFE_NO_PAD.encode(v.to_string());
    let claims = json!({ "iss": a.client_email, "scope": SCOPE, "aud": TOKEN_URL, "iat": now, "exp": now + 3600 });
    let unsigned = format!("{}.{}", part(json!({ "alg": "RS256", "typ": "JWT" })), part(claims));
    let key = key_pair(&a.private_key)?;
    let mut sig = vec![0; key.public().modulus_len()];
    key.sign(&RSA_PKCS1_SHA256, &SystemRandom::new(), unsigned.as_bytes(), &mut sig).map_err(|_| Fail("Signieren fehlgeschlagen".into()))?;
    Ok(format!("{unsigned}.{}", URL_SAFE_NO_PAD.encode(sig)))
}

struct Token {
    email: String,
    value: String,
    expires: i64,
}
static CACHED: Mutex<Option<Token>> = Mutex::new(None);

/// Zugriffstoken für FCM; zwischengespeichert bis kurz vor Ablauf. Fehler mit der Meldung von Google.
async fn access_token(a: &ServiceAccount, force: bool) -> Res<String> {
    if !force {
        if let Some(t) = CACHED.lock().as_ref().filter(|t| t.email == a.client_email && t.expires - 60_000 > now_ms()) {
            return Ok(t.value.clone());
        }
    }
    let form = [("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer".to_string()), ("assertion", signed_jwt(a, now_ms() / 1000)?)];
    let r = HTTP
        .post(TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(query_string(&form))
        .timeout(secs(TIMEOUT_S))
        .send()
        .await
        .map_err(|e| Fail(format!("Google nicht erreichbar ({}). Der Core braucht Internetzugang zu oauth2.googleapis.com.", Fail::from(e))))?;
    let status = r.status();
    let v = body_json(r).await.unwrap_or(Value::Null);
    let Some(token) = v["access_token"].as_str().filter(|_| status.is_success()) else {
        let why = v["error_description"].as_str().or(v["error"].as_str()).map_or_else(|| format!("HTTP {}", status.as_u16()), String::from);
        return fail(format!("Google lehnt den Schlüssel ab: {why}"));
    };
    let expires = now_ms() + v["expires_in"].as_i64().unwrap_or(3600) * 1000;
    *CACHED.lock() = Some(Token { email: a.client_email.clone(), value: token.into(), expires });
    Ok(token.into())
}

/// Speichert den Schlüssel erst, wenn Google ihn akzeptiert (Token-Tausch klappt).
pub async fn save(a: &ServiceAccount) -> Res<()> {
    let data = encrypt(&serde_json::to_string(a)?)?;
    access_token(a, true).await?;
    db::set_setting("push", &data)
}

pub fn clear() -> Res<()> {
    db::clear_setting("push")?;
    *CACHED.lock() = None;
    Ok(())
}

pub fn register_device(token: &str, session: Option<&str>) -> Res<()> {
    db::run(
        "INSERT INTO push_tokens (token, session_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)
         ON CONFLICT(token) DO UPDATE SET session_id = ?2, updated_at = ?3",
        params![token, session, now_iso()],
    )?;
    Ok(())
}
pub fn unregister_device(token: &str) -> Res<()> {
    db::run("DELETE FROM push_tokens WHERE token = ?", [token])?;
    Ok(())
}

pub struct PushMessage {
    pub title: String,
    pub body: String,
    /// Zusatzdaten für die App (Werte müssen Text sein).
    pub data: Value,
}

enum Outcome {
    Sent,
    /// Token ungültig: App deinstalliert oder Token erneuert.
    Invalid,
    /// Zugriffstoken abgelaufen.
    Unauthorized,
    Failed(String),
}

async fn send_one(a: &ServiceAccount, token: &str, m: &PushMessage, auth: &str) -> Res<Outcome> {
    let body = json!({ "message": {
        "token": token,
        "notification": { "title": m.title, "body": m.body },
        "data": m.data,
        "android": { "priority": "HIGH", "notification": { "channel_id": ANDROID_CHANNEL_ID } },
    }});
    let url = format!("https://fcm.googleapis.com/v1/projects/{}/messages:send", enc(&a.project_id));
    let r = HTTP.post(url).bearer_auth(auth).json(&body).timeout(secs(TIMEOUT_S)).send().await?;
    let status = r.status();
    if status.is_success() {
        return Ok(Outcome::Sent);
    }
    let err = body_json(r).await.unwrap_or(Value::Null)["error"].take();
    let detail = err["details"].as_array().and_then(|d| d.iter().find_map(|x| x["errorCode"].as_str()));
    let code = detail.or(err["status"].as_str());
    let message = err["message"].as_str().unwrap_or("");
    let bad_token = code == Some("INVALID_ARGUMENT") && re!("(?i)registration token").is_match(message);
    Ok(match (status.as_u16(), code) {
        (401, _) => Outcome::Unauthorized,
        (404, _) | (_, Some("UNREGISTERED")) => Outcome::Invalid,
        _ if bad_token => Outcome::Invalid,
        (s, c) => {
            let what = c.map_or_else(|| format!("HTTP {s}"), String::from);
            Outcome::Failed(if message.is_empty() { what } else { cut(&format!("{what}: {message}"), 300).into() })
        }
    })
}

/// Schickt eine Meldung an alle Geräte. Fehler stehen im Ergebnis.
pub async fn send_push(m: PushMessage) -> PushResult {
    let Some(a) = read_account() else {
        return PushResult { skipped: Some("Push ist nicht eingerichtet".into()), ..Default::default() };
    };
    let tokens = match device_tokens() {
        Ok(t) if t.is_empty() => return PushResult { skipped: Some("Kein Gerät angemeldet".into()), ..Default::default() },
        Ok(t) => t,
        Err(e) => return PushResult { error: Some(e.0), ..Default::default() },
    };
    let mut out = PushResult::default();
    let work = async {
        let mut auth = access_token(&a, false).await?;
        for token in &tokens {
            let mut r = send_one(&a, token, &m, &auth).await?;
            if matches!(r, Outcome::Unauthorized) {
                auth = access_token(&a, true).await?;
                r = send_one(&a, token, &m, &auth).await?;
            }
            let error = match r {
                Outcome::Sent => {
                    out.sent += 1;
                    continue;
                }
                Outcome::Invalid => {
                    unregister_device(token)?;
                    "Token ungültig".into()
                }
                Outcome::Unauthorized => "Zugriff abgelehnt".into(),
                Outcome::Failed(e) => e,
            };
            out.failed += 1;
            out.error = Some(error);
        }
        Ok::<_, Fail>(())
    };
    if let Err(e) = work.await {
        out.failed = tokens.len() - out.sent;
        out.error = Some(cut(&e.0, 300).into());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Testschlüssel aus `openssl genpkey`, nirgends im Einsatz.
    #[test]
    fn jwt_laesst_sich_pruefen() {
        let pem = &format!("-----BEGIN PRIVATE KEY-----\n{}-----END PRIVATE KEY-----\n", include_str!("assets/test_rsa.txt"));
        let a =
            parse_service_account(&json!({ "type": "service_account", "project_id": "p", "client_email": "a@b", "private_key": pem })).ok().unwrap();
        let jwt = signed_jwt(&a, 1_700_000_000).ok().unwrap();
        let (unsigned, sig) = jwt.rsplit_once('.').unwrap();
        let public = key_pair(pem).ok().unwrap().public().as_ref().to_vec();
        ring::signature::UnparsedPublicKey::new(&ring::signature::RSA_PKCS1_2048_8192_SHA256, public)
            .verify(unsigned.as_bytes(), &URL_SAFE_NO_PAD.decode(sig).unwrap())
            .unwrap();
    }
}
