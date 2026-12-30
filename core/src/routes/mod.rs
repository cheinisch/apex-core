//! Routen je Resource. Neue Resource: eigene Datei mit `router()`, hier eingehängt.

pub mod activity;
pub mod agenda;
pub mod agents;
pub mod auth;
pub mod chat;
pub mod chromecast;
pub mod comm;
pub mod firecrawl;
pub mod mail;
pub mod mcp;
pub mod mcp_servers;
pub mod memories;
pub mod messages;
pub mod news;
pub mod nextcloud;
pub mod ollama;
pub mod openai_key;
pub mod ops;
pub mod presence;
pub mod prices;
pub mod profile;
pub mod projects;
pub mod push;
pub mod salutations;
pub mod scheduled_messages;
pub mod settings;
pub mod sky;
pub mod stt;
pub mod supervisor;
pub mod system;
pub mod tasks;
pub mod telegram;
pub mod tools;
pub mod tts;
pub mod vane;
pub mod weather;

use axum::Router;
use std::collections::HashMap;

/// Parameter hinter dem `?`.
pub type Params = axum::extract::Query<HashMap<String, String>>;

pub fn all() -> Router {
    [
        activity::router,
        agenda::router,
        agents::router,
        auth::router,
        chat::router,
        chromecast::router,
        comm::router,
        firecrawl::router,
        mail::router,
        mcp::router,
        mcp_servers::router,
        memories::router,
        messages::router,
        news::router,
        nextcloud::router,
        ollama::router,
        ops::router,
        presence::router,
        prices::router,
        profile::router,
        projects::router,
        push::router,
        salutations::router,
        scheduled_messages::router,
        settings::router,
        sky::router,
        stt::router,
        supervisor::router,
        system::router,
        tasks::router,
        telegram::router,
        tools::router,
        tts::router,
        vane::router,
        weather::router,
    ]
    .iter()
    .fold(Router::new(), |app, router| app.merge(router()))
}
