//! Speicher der Erinnerungen: eine YAML-Datei je Eintrag unter `data/memory/<ID>.yml`
//! (Ordner über APEX_FILES_DIR, Container: /data/memory). Die Dateien sind die einzige Quelle;
//! der Suchindex in SQLite (memory/) ist nur eine Ableitung davon.

use crate::files::{memory_dir, write_atomic};
use crate::memory::search::{index_memory, unindex_memory};
use crate::util::{is_safe_id, Fail, Res};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default, deserialize_with = "or_default")]
    pub tags: Vec<String>,
    #[serde(default = "manual")]
    pub source: String,
    #[serde(default, deserialize_with = "or_default")]
    pub created_at: String,
    #[serde(default, deserialize_with = "or_default")]
    pub updated_at: String,
    /// Projekt, dem die Erinnerung gehört; leer = global.
    #[serde(default)]
    pub project_id: Option<String>,
}

fn manual() -> String {
    "manual".into()
}
/// `null` in von Hand geänderten Dateien wie ein fehlendes Feld behandeln.
fn or_default<'de, D: serde::Deserializer<'de>, T: Default + Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    Ok(Option::deserialize(d)?.unwrap_or_default())
}

fn file_of(id: &str) -> PathBuf {
    memory_dir().join(format!("{id}.yml"))
}

fn read_file(file: &Path) -> Option<Memory> {
    let read = || -> Res<Memory> {
        let mut m: Memory = serde_yaml_ng::from_str(&fs::read_to_string(file)?).map_err(|e| Fail(e.to_string()))?;
        if !is_safe_id(&m.id) {
            return Err(Fail("ungültige id".into()));
        }
        m.project_id = m.project_id.filter(|p| !p.is_empty());
        Ok(m)
    };
    read().map_err(|e| eprintln!("Erinnerung übersprungen ({}): {e}", file.file_name().unwrap_or_default().to_string_lossy())).ok()
}

/// Alle Erinnerungen, neueste zuerst.
pub fn list() -> Vec<Memory> {
    let Ok(dir) = fs::read_dir(memory_dir()) else { return vec![] };
    let mut files: Vec<PathBuf> = dir.filter_map(|e| Some(e.ok()?.path())).filter(|p| p.extension().is_some_and(|x| x == "yml")).collect();
    files.sort();
    let mut out: Vec<Memory> = files.iter().filter_map(|f| read_file(f)).collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

pub fn get(id: &str) -> Option<Memory> {
    let file = file_of(id);
    (is_safe_id(id) && file.exists()).then(|| read_file(&file))?
}

pub fn write(m: &Memory) -> Res<()> {
    write_atomic(&file_of(&m.id), &serde_yaml_ng::to_string(m).map_err(|e| Fail(e.to_string()))?)?;
    index_memory(m);
    Ok(())
}

pub fn remove(id: &str) -> Res<bool> {
    let file = file_of(id);
    if !is_safe_id(id) || !file.exists() {
        return Ok(false);
    }
    fs::remove_file(file)?;
    unindex_memory(id);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn liest_dateien_des_alten_cores() {
        let yml = "id: ab-1\ntitle: Kaffee\ncontent: |-\n  Trinkt Kaffee: schwarz\n  # ohne Zucker\ntags:\n  - essen\n  - \"123\"\nsource: auto\ncreatedAt: 2026-12-01T08:00:00.000Z\nupdatedAt: 2026-12-01T08:00:00.000Z\nprojectId: null\n";
        let m: Memory = serde_yaml_ng::from_str(yml).unwrap();
        assert_eq!(m.content, "Trinkt Kaffee: schwarz\n# ohne Zucker");
        assert_eq!(m.tags, ["essen", "123"]);
        assert_eq!(m.created_at, "2026-12-01T08:00:00.000Z");
        assert_eq!(m.project_id, None);
        let again: Memory = serde_yaml_ng::from_str(&serde_yaml_ng::to_string(&m).unwrap()).unwrap();
        assert_eq!(again.content, m.content);
    }
}
