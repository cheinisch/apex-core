//! Systemwerte des Hosts. Der Core läuft in einem Container, liest aber /proc des Hosts (Kernel-Werte
//! sind nicht container-spezifisch). CPU wird im Hintergrund alle 5 s gemessen, damit die Anfrage
//! selbst nicht warten muss. GPU nur, wenn `nvidia-smi` verfügbar ist – sonst `null`.

use crate::http::{secs, HTTP, TOOLS_URL};
use crate::ollama::{running, settings_model, url};
use crate::util::*;
use axum::routing::get;
use axum::Router;
use serde_json::{json, Value};
use std::fs::read_to_string;
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};

pub fn router() -> Router {
    Router::new().route("/system", get(system))
}

static CPU: AtomicU32 = AtomicU32::new(0);

/// Leerlauf und Gesamtzeit der CPU seit dem Start.
fn read_cpu() -> Option<(f64, f64)> {
    let stat = read_to_string("/proc/stat").ok()?;
    let v: Vec<f64> = stat.lines().next()?.split_whitespace().skip(1).filter_map(|n| n.parse().ok()).collect();
    Some((v.get(3)? + v.get(4)?, v.iter().sum())) // idle + iowait
}

pub fn start_sampler() {
    tokio::spawn(async {
        let mut last = read_cpu();
        loop {
            sleep_ms(5000).await;
            let now = read_cpu();
            if let (Some((i0, t0)), Some((i1, t1))) = (last, now) {
                if t1 > t0 {
                    CPU.store(((1.0 - (i1 - i0) / (t1 - t0)) * 100.0).round().max(0.0) as u32, Relaxed);
                }
            }
            last = now;
        }
    });
}

/// RAM-Belegung in Prozent; `MemAvailable`, weil Cache sonst als belegt zählt.
fn read_ram() -> i64 {
    let info = read_to_string("/proc/meminfo").unwrap_or_default();
    let field = |k: &str| info.lines().find_map(|l| l.strip_prefix(k)?.split_whitespace().next()?.parse::<f64>().ok()).unwrap_or(0.0);
    let total = field("MemTotal:");
    if total > 0.0 {
        ((1.0 - field("MemAvailable:") / total) * 100.0).round() as i64
    } else {
        0
    }
}

/// `{util, vram}` in Prozent.
async fn read_gpu() -> Option<Value> {
    let out = tokio::process::Command::new("nvidia-smi")
        .args(["--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"])
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(secs(2), out).await.ok()?.ok().filter(|o| o.status.success())?;
    let line = String::from_utf8(out.stdout).ok()?;
    let v: Vec<f64> = line.lines().next()?.split(',').filter_map(|n| n.trim().parse().ok()).collect();
    let [util, used, total] = v[..] else { return None };
    Some(json!({ "util": num(util), "vram": if total > 0.0 { num((used / total * 100.0).round()) } else { json!(0) } }))
}

fn service(name: &str, value: impl Into<String>, ok: bool) -> Value {
    json!({ "name": name, "value": value.into(), "ok": ok })
}

async fn tools_status() -> Value {
    match HTTP.get(format!("{}/healthz", *TOOLS_URL)).timeout(secs(2)).send().await {
        Ok(r) if r.status().is_success() => service("Tools", "online", true),
        Ok(r) => service("Tools", format!("Fehler {}", r.status().as_u16()), false),
        Err(_) => service("Tools", "offline", false),
    }
}

async fn model_status(base: &str, model: &str) -> Value {
    if base.is_empty() {
        return service("Modell", "nicht konfiguriert", false);
    }
    match running(base).await {
        None => service("Modell", "Ollama offline", false),
        Some(names) if names.iter().any(|n| n == model) => service("Modell", format!("{model} geladen"), true),
        Some(_) if model.is_empty() => service("Modell", "kein Modell gewählt", false),
        Some(_) => service("Modell", format!("{model} nicht geladen"), false),
    }
}

async fn system() -> Api {
    let (base, model) = (url(), settings_model());
    let (gpu, tools, ollama) = tokio::join!(read_gpu(), tools_status(), model_status(&base, &model));
    ok(json!({
        "host": std::env::var("APEX_HOST_NAME").unwrap_or_else(|_| "apex-node".into()),
        "cpu": CPU.load(Relaxed),
        "ram": read_ram(),
        "model": model,
        "gpu": gpu,
        "services": [service("Core", "online", true), ollama, tools],
    }))
}
