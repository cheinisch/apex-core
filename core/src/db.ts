import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Eine einzelne SQLite-Datei als Gedächtnis des Apex-Core.
 *
 * Warum SQLite für ein Agentic OS:
 * - eine Datei, die sich mitsichern, kopieren und inspizieren lässt (kein eigener DB-Server nötig)
 * - strukturierte Abfragen (SQL), statt Agenten eigene Formate schreiben zu lassen
 * - genug Durchsatz für einen einzelnen Haushalt/Homelab, WAL erlaubt parallele Leser
 * - Erweiterbar: Volltextindex (FTS5) und Embeddings für die Gedächtnissuche liegen schon in derselben Datei
 *   (siehe memory/); `sqlite-vec` ließe sich später hinter dieselbe Schnittstelle setzen
 */
const path = process.env.APEX_DB_PATH ?? './data/apex.db';
mkdirSync(dirname(path), { recursive: true });

export const db = new Database(path);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('system','user','assistant','error')),
    content         TEXT NOT NULL,
    model           TEXT,
    created_at      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

  CREATE TABLE IF NOT EXISTS settings (
    id         TEXT PRIMARY KEY DEFAULT 'app',
    data       TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memories (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    content    TEXT NOT NULL,
    tags       TEXT NOT NULL DEFAULT '[]',
    source     TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);

  CREATE TABLE IF NOT EXISTS projects (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'aktiv',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_projects_created ON projects(created_at);

  CREATE TABLE IF NOT EXISTS project_tasks (
    project_id TEXT NOT NULL,
    task_id    TEXT NOT NULL,
    added_at   TEXT NOT NULL,
    PRIMARY KEY (project_id, task_id)
  );
  CREATE INDEX IF NOT EXISTS idx_project_tasks_task ON project_tasks(task_id);

  CREATE TABLE IF NOT EXISTS notifications (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'message',
    priority   TEXT NOT NULL DEFAULT 'normal',
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    channels   TEXT NOT NULL DEFAULT '[]',
    telegram   TEXT,
    error      TEXT,
    read_at    TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

  -- Zeitversetzte Nachrichten aus dem Chat, siehe scheduledMessages.ts.
  CREATE TABLE IF NOT EXISTS scheduled_messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    body            TEXT NOT NULL,
    due_at          TEXT NOT NULL,
    kind            TEXT NOT NULL DEFAULT 'text' -- 'text' = Wortlaut senden, 'task' = Auftrag ausführen
  );

  -- Geräte-Tokens der Android-App für Push (FCM), siehe push.ts. session_id = Sitzung, mit der sich das Gerät angemeldet hat.
  CREATE TABLE IF NOT EXISTS push_tokens (
    token      TEXT PRIMARY KEY,
    session_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    due        TEXT,
    done       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due);

  CREATE TABLE IF NOT EXISTS price_items (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    url              TEXT NOT NULL UNIQUE,
    shop             TEXT,
    currency         TEXT NOT NULL DEFAULT 'EUR',
    target_price     REAL,
    interval_minutes INTEGER NOT NULL DEFAULT 360,
    active           INTEGER NOT NULL DEFAULT 1,
    created_at       TEXT NOT NULL,
    last_checked_at  TEXT,
    last_price       REAL,
    last_error       TEXT,
    alerted_price    REAL
  );

  CREATE TABLE IF NOT EXISTS price_history (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id    TEXT NOT NULL REFERENCES price_items(id) ON DELETE CASCADE,
    checked_at TEXT NOT NULL,
    price      REAL NOT NULL,
    currency   TEXT,
    available  INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_price_history_item ON price_history(item_id, checked_at);

  -- Nachrichten-Feeds (RSS/Atom) des News-Agenten, gepflegt unter Einstellungen → Nachrichten, siehe newsStore.ts.
  CREATE TABLE IF NOT EXISTS news_feeds (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    url        TEXT NOT NULL UNIQUE,
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  -- Spuren der Agentenläufe (append-only, die letzten 2 000 bleiben), siehe traceStore.ts.
  CREATE TABLE IF NOT EXISTS traces (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    agent       TEXT NOT NULL,
    task        TEXT NOT NULL,
    model       TEXT,
    started_at  TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    ok          INTEGER NOT NULL,
    error       TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_traces_agent ON traces(agent, id);

  -- Suchindex der Erinnerungen. Nur eine Ableitung der YAML-Dateien (data/memory), jederzeit neu aufbaubar.
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
    id UNINDEXED, title, content, tags,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  -- Embeddings der Erinnerungen (Float32, normiert); nur gefüllt, wenn ein Embedding-Modell gewählt ist.
  CREATE TABLE IF NOT EXISTS memory_vectors (
    id    TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    hash  TEXT NOT NULL,
    dim   INTEGER NOT NULL,
    vec   BLOB NOT NULL
  );
`);

// Migration: Chats können einem Projekt zugeordnet sein (siehe projectStore.ts).
if (!(db.prepare('PRAGMA table_info(conversations)').all() as { name: string }[]).some((c) => c.name === 'project_id')) {
  db.exec('ALTER TABLE conversations ADD COLUMN project_id TEXT');
}

// Migration: Meldungen merken sich ihr Gespräch, damit ein Klick dorthin führt.
if (!(db.prepare('PRAGMA table_info(notifications)').all() as { name: string }[]).some((c) => c.name === 'conversation_id')) {
  db.exec('ALTER TABLE notifications ADD COLUMN conversation_id TEXT');
}

// Migration: Neben festen Texten gibt es geplante Aufträge.
if (!(db.prepare('PRAGMA table_info(scheduled_messages)').all() as { name: string }[]).some((c) => c.name === 'kind')) {
  db.exec("ALTER TABLE scheduled_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
}

// Migration: Ablauf (Bausteine und Verbindungen) als JSON-Spalte, für bestehende Datenbanken nachgerüstet.
if (!(db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).some((c) => c.name === 'flow')) {
  db.exec(`ALTER TABLE tasks ADD COLUMN flow TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}'`);
}
