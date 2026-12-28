//! Suche in den Erinnerungen. Chat und Routen sprechen nie ein Backend direkt an, sondern `search::search_memories()`.

pub mod backend;
pub mod fts;
pub mod search;
pub mod vector;
