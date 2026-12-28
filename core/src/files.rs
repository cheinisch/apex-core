//! Dateien aus Chats und Projekten, für den Host sichtbar unter `data/`:
//!   chats/<Chat-ID>/<Zeitstempel>-<Nr>.<ext>   lange Codeblöcke (ab 25 Zeilen) aus Antworten
//!   projects/<ID>.yml                          Beschreibungen der Projekte
//!   tasks/<Aufgaben-ID>.yml                    Aufgaben und ihre Abläufe (schreibt der Python-Dienst tools/)
//!   memory/<ID>.yml                            Erinnerungen
//! Der Wurzelordner kommt aus APEX_FILES_DIR (Container: /data, sonst ./data).

use crate::re;
use crate::util::{now_iso, Res};
use std::fs;
use std::path::{Path, PathBuf};

/// Ab dieser Zeilenzahl wird ein Codeblock als Datei gespeichert (wie im Chat als Karte gezeigt).
const LONG_CODE_LINES: usize = 25;

fn root() -> PathBuf {
    std::env::var("APEX_FILES_DIR").unwrap_or_else(|_| "./data".into()).into()
}
pub fn projects_dir() -> PathBuf {
    root().join("projects")
}
pub fn memory_dir() -> PathBuf {
    root().join("memory")
}
/// Wissen über den Nutzer als Markdown-Datei (von der Einstellungsseite bearbeitet).
pub fn profile_file() -> PathBuf {
    root().join("profile.md")
}

/// Legt die Grundordner an, falls sie fehlen.
pub fn ensure_dirs() -> Res<()> {
    for d in ["chats", "projects", "tasks", "memory"] {
        fs::create_dir_all(root().join(d))?;
    }
    Ok(())
}

/// Schreibt atomar: erst eine Zwischendatei, dann umbenennen.
pub fn write_atomic(file: &Path, content: &str) -> Res<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = file.as_os_str().to_owned();
    tmp.push(".tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, file)?;
    Ok(())
}

fn extension(lang: &str) -> String {
    match lang {
        "javascript" | "js" => "js",
        "typescript" | "ts" => "ts",
        "python" | "py" => "py",
        "bash" | "sh" | "shell" => "sh",
        "rust" => "rs",
        "yaml" | "yml" => "yml",
        "markdown" | "md" => "md",
        "text" => "txt",
        _ => {
            let clean: String = lang.chars().filter(char::is_ascii_alphanumeric).collect();
            return if clean.is_empty() { "txt".into() } else { clean };
        }
    }
    .into()
}

/// Speichert lange Codeblöcke eines Antworttextes im Ordner des Chats.
/// Gibt die Pfade relativ zu `data/` zurück, z. B. `chats/<id>/<datei>`.
pub fn save_long_code(conv_id: &str, text: &str) -> Res<Vec<String>> {
    if !re!(r"^[A-Za-z0-9_-]{1,64}$").is_match(conv_id) {
        return Ok(vec![]);
    }
    let dir = root().join("chats").join(conv_id);
    let stamp = now_iso().replace([':', '.'], "-");
    let mut saved = vec![];
    for (i, m) in re!(r"```([\w+#.-]*)\n([\s\S]*?)```").captures_iter(text).enumerate() {
        let body = &m[2];
        if body.strip_suffix('\n').unwrap_or(body).split('\n').count() < LONG_CODE_LINES {
            continue;
        }
        fs::create_dir_all(&dir)?;
        let name = format!("{stamp}-{}.{}", i + 1, extension(&m[1].to_lowercase()));
        fs::write(dir.join(&name), body)?;
        saved.push(format!("chats/{conv_id}/{name}"));
    }
    Ok(saved)
}
