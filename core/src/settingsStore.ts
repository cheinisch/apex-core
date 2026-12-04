import { db } from './db.js';

/**
 * Einstellungen des Dashboards als ein JSON-Objekt in SQLite (Tabelle `settings`, Zeile `app`).
 * Der Core kennt die einzelnen Felder nur dort, wo er sie braucht (Ollama-Adresse, Modell, ...).
 */
export function readSettings(): Record<string, unknown> {
  const row = db.prepare('SELECT data FROM settings WHERE id = ?').get('app') as { data: string } | undefined;
  if (!row) return {};
  try {
    return JSON.parse(row.data) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function writeSettings(data: Record<string, unknown>): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('app', @data, @updated_at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @updated_at`,
  ).run({ data: JSON.stringify(data), updated_at: new Date().toISOString() });
}

/** Name des Assistenten aus den Einstellungen; leer = „Apex“. */
export function assistantName(): string {
  const v = readSettings().assistantName;
  return (typeof v === 'string' && v.replace(/\s+/g, ' ').trim().slice(0, 40)) || 'Apex';
}
