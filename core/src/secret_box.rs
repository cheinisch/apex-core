//! Gemeinsame Verschlüsselung für Zugangsdaten in der Tabelle `settings` (Postfach, Push-Schlüssel, API-Schlüssel):
//! AES-256-GCM, Schlüssel aus `APEX_SECRET_KEY` (nie in der Datenbank). Ohne Schlüssel wird nichts gespeichert.

use crate::util::{fail, Fail, Res};
use aes_gcm::aead::Aead;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const TAG: usize = 16;

fn secret() -> Option<String> {
    std::env::var("APEX_SECRET_KEY").ok().filter(|s| !s.is_empty())
}
fn cipher(secret: &str) -> Aes256Gcm {
    Aes256Gcm::new(&Sha256::digest(secret.as_bytes()))
}

pub fn key_missing() -> bool {
    secret().is_none()
}

/// Verschlüsselt `plain`; Fehler, wenn `APEX_SECRET_KEY` fehlt.
pub fn encrypt(plain: &str) -> Res<String> {
    encrypt_with(&secret().ok_or(Fail("APEX_SECRET_KEY ist nicht gesetzt".into()))?, plain)
}

/// Entschlüsselt; Fehler bei fehlendem oder falschem Schlüssel und bei beschädigten Daten.
pub fn decrypt(raw: &str) -> Res<String> {
    decrypt_with(&secret().ok_or(Fail("APEX_SECRET_KEY ist nicht gesetzt".into()))?, raw)
}

fn encrypt_with(secret: &str, plain: &str) -> Res<String> {
    let iv: [u8; 12] = rand::random();
    let sealed = cipher(secret).encrypt(Nonce::from_slice(&iv), plain.as_bytes()).map_err(|_| Fail("Verschlüsselung fehlgeschlagen".into()))?;
    let (data, tag) = sealed.split_at(sealed.len() - TAG);
    Ok(json!({ "v": 1, "iv": STANDARD.encode(iv), "tag": STANDARD.encode(tag), "data": STANDARD.encode(data) }).to_string())
}

fn decrypt_with(secret: &str, raw: &str) -> Res<String> {
    let v: Value = serde_json::from_str(raw)?;
    let part = |k: &str| STANDARD.decode(v[k].as_str().unwrap_or("")).map_err(|_| Fail("beschädigte Daten".into()));
    let (iv, tag, mut data) = (part("iv")?, part("tag")?, part("data")?);
    if iv.len() != 12 || tag.len() != TAG {
        return fail("beschädigte Daten");
    }
    data.extend(tag);
    let plain = cipher(secret).decrypt(Nonce::from_slice(&iv), data.as_slice()).map_err(|_| Fail("falscher Schlüssel".into()))?;
    String::from_utf8(plain).map_err(|_| Fail("beschädigte Daten".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hin_und_zurueck() {
        let sealed = encrypt_with("geheim", "Passwörter 📨").unwrap();
        assert_eq!(decrypt_with("geheim", &sealed).unwrap(), "Passwörter 📨");
        assert!(decrypt_with("falsch", &sealed).is_err());
    }
}
