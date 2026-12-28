//! Apex-Core: API für Dashboard, Android-App und CLI, Chat mit Werkzeugen, Gedächtnis, Zustellung und Hintergrundläufe.
//! Agenten laufen im Python-Dienst `tools/`, der Core reicht ihnen Daten durch und führt Vorschläge aus.

mod agent_status;
mod agents;
mod auth;
mod briefing;
mod briefing_flow;
mod cards;
mod chat_notify;
mod chromecast;
mod comm;
mod db;
mod files;
mod http;
mod mail;
mod mail_watch;
mod mcp_client;
mod memory;
mod memory_agent;
mod memory_store;
mod news_intent;
mod news_store;
mod nextcloud;
mod ollama;
mod ollama_watch;
mod openai_tts;
mod planner_client;
mod presence;
mod price_store;
mod price_watch;
mod profile_assistant;
mod profile_interview;
mod profile_store;
mod project_store;
mod prompts;
mod push;
mod routes;
mod salutations;
mod scheduled_messages;
mod scheduler;
mod search;
mod secret_box;
mod settings_store;
mod task_runs;
mod telegram;
mod telegram_inbox;
mod timezone;
mod tools;
mod trace_store;
mod util;

use axum::extract::Request;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::{from_fn, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Router, ServiceExt};
use tower_http::normalize_path::NormalizePathLayer;
use tower_layer::Layer;
use util::{bad, Api, Res};

async fn not_found() -> Api {
    Err(bad(404, "not found"))
}

/// Zugriff von anderen Adressen (Entwicklung, eigene Clients); Anmeldung braucht es trotzdem.
async fn cors(req: Request, next: Next) -> Response {
    let preflight = req.method() == Method::OPTIONS;
    let wanted = req.headers().get(header::ACCESS_CONTROL_REQUEST_HEADERS).cloned();
    let mut res = if preflight { StatusCode::NO_CONTENT.into_response() } else { next.run(req).await };
    let h = res.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    if preflight {
        h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET,HEAD,PUT,PATCH,POST,DELETE"));
        if let Some(w) = wanted {
            h.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, w);
        }
    }
    res
}

/// Bearbeitet die Anfrage auch dann zu Ende, wenn der Client vorher auflegt: Agenten führen am Ende Änderungen aus,
/// die nicht halb fertig liegen bleiben dürfen. Ausnahme ist die Sprachausgabe, dort soll ein Abbruch durchschlagen.
/// Ein Absturz in einer Route wird so auch zu einer Antwort mit 500.
async fn outlive_client(req: Request, next: Next) -> Response {
    if req.uri().path() == "/tts/speak" {
        return next.run(req).await;
    }
    tokio::spawn(next.run(req)).await.unwrap_or_else(|_| bad(500, "Interner Fehler").into_response())
}

fn app() -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .merge(routes::all())
        .fallback(not_found)
        .method_not_allowed_fallback(not_found)
        .layer(from_fn(auth::require_auth))
        .layer(from_fn(outlive_client))
        .layer(from_fn(cors))
}

fn warn(what: &str, r: Res<()>) {
    if let Err(e) = r {
        eprintln!("{what}: {e}");
    }
}

/// Wartet auf das Ende (Strg+C, `docker stop`, systemd).
async fn shutdown() {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("Signal");
    let mut int = signal(SignalKind::interrupt()).expect("Signal");
    tokio::select! { _ = term.recv() => {}, _ = int.recv() => {} }
}

/// `apex-core mcp-key create <Name> | list | revoke <ID>`
fn mcp_key_command(args: &[String]) -> Res<()> {
    db::open()?;
    match args {
        [cmd, name] if cmd == "create" => {
            println!("Schlüssel (wird nur jetzt angezeigt):\n{}", auth::create_mcp_key(name)?);
        }
        [cmd] if cmd == "list" => {
            for k in auth::mcp_keys()? {
                println!("{}  {}  {}", k.id, k.created_at, k.name);
            }
        }
        [cmd, id] if cmd == "revoke" => {
            println!("{}", if auth::revoke_mcp_key(id)? { "Widerrufen." } else { "Nicht gefunden." });
        }
        _ => println!("Aufruf: apex-core mcp-key create <Name> | list | revoke <ID>"),
    }
    Ok(())
}

/// `apex-core mcp-server add <Name> <URL> [--write] | list | test <Name> [Werkzeug JSON] | remove <Name>`
/// Den Token liest `add` von der Standardeingabe, damit er nicht in der Shell-Historie landet.
async fn mcp_server_command(args: &[String]) -> Res<()> {
    db::open()?;
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        ["add", name, url, rest @ ..] if rest.is_empty() || rest == ["--write"] => {
            eprintln!("Bearer-Token eingeben (leer = ohne), dann Enter:");
            let mut token = String::new();
            std::io::stdin().read_line(&mut token)?;
            mcp_client::add(name, url, token.trim(), !rest.is_empty())?;
            println!("Gespeichert. Nach spätestens 5 Minuten im Chat verfügbar.");
        }
        ["list"] => {
            for s in mcp_client::servers()? {
                println!("{}  {}  {}", s.name, s.url, if s.allow_write { "lesen+schreiben" } else { "nur lesen" });
            }
        }
        ["test", name, call @ ..] => {
            let Some(server) = mcp_client::servers()?.into_iter().find(|s| s.name == *name) else {
                return util::fail("unbekannter MCP-Server");
            };
            match call {
                [] => {
                    for t in mcp_client::tools_of(&server).await? {
                        println!("{}", t["function"]["name"].as_str().unwrap_or(""));
                    }
                }
                [tool, json] => println!("{}", mcp_client::call(&format!("mcp__{name}__{tool}"), &serde_json::from_str(json)?).await),
                _ => return util::fail("Aufruf: mcp-server test <Name> [Werkzeug '{JSON}']"),
            }
        }
        ["remove", name] => println!("{}", if mcp_client::remove(name)? { "Entfernt." } else { "Nicht gefunden." }),
        _ => println!("Aufruf: apex-core mcp-server add <Name> <URL> [--write] | list | test <Name> | remove <Name>"),
    }
    Ok(())
}

async fn serve() -> Res<()> {
    db::open()?;
    warn("Briefing-Chats nicht zusammengeführt", briefing::merge_old_chats());
    warn("Erinnerungs-Import fehlgeschlagen", routes::memories::import_legacy());
    tokio::spawn(async { warn("Aufgaben-Import fehlgeschlagen", routes::tasks::import_legacy().await) });
    auth::bootstrap_from_env()?;
    news_store::seed_defaults()?;
    files::ensure_dirs()?;

    let port = std::env::var("PORT").ok().and_then(|p| p.trim().parse::<u16>().ok()).unwrap_or(8080);
    // `::` nimmt auch IPv4 an; ohne IPv6 im System nur IPv4.
    let listener = match tokio::net::TcpListener::bind(("::", port)).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind(("0.0.0.0", port)).await?,
    };
    println!("apex-core läuft auf :{port}");
    ollama_watch::start();
    scheduler::start();
    scheduled_messages::start();
    telegram_inbox::start();
    mail_watch::start();
    routes::system::start_sampler();

    let service = ServiceExt::<Request>::into_make_service(NormalizePathLayer::trim_trailing_slash().layer(app()));
    tokio::select! {
        r = axum::serve(listener, service) => r?,
        _ = shutdown() => {}
    }
    Ok(())
}

/// Ein Thread genügt für einen Haushalt. Zwischen zwei `await` läuft nichts dazwischen, Lesen-Ändern-Schreiben
/// der Einstellungen und Sitzungen ist damit ohne weitere Sperren sicher.
#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "mcp-key") {
        if let Err(e) = mcp_key_command(&args[1..]) {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    if args.first().is_some_and(|a| a == "mcp-server") {
        if let Err(e) = mcp_server_command(&args[1..]).await {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }
    if let Err(e) = serve().await {
        eprintln!("apex-core startet nicht: {e}");
        std::process::exit(1);
    }
}
