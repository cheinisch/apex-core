import { db } from './db.js';

/*
 * Nextcloud-Konfiguration im Core: Zugangsdaten (Adresse, Benutzer, App-Passwort) liegen in einer eigenen
 * Zeile `nextcloud` der Tabelle `settings`; `GET /settings` liefert sie nicht aus.
 * Die eigentliche Arbeit (Termine und Aufgaben über CalDAV, Notizen über die Notes-API) erledigt der Python-Dienst `tools/`
 * (app/caldav_client.py, app/notes_client.py, Agent in app/calendar_agent.py). Der Core reicht die Zugangsdaten nur durch.
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

export interface NextcloudConfig {
  url: string;
  username: string;
  password: string;
}

export function nextcloudConfig(): NextcloudConfig | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'nextcloud'").get() as { data: string } | undefined;
  if (!row) return null;
  try {
    const c = JSON.parse(row.data) as Partial<NextcloudConfig>;
    return c.url && c.username && c.password ? { url: c.url, username: c.username, password: c.password } : null;
  } catch {
    return null;
  }
}

export function saveNextcloud(cfg: NextcloudConfig): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('nextcloud', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data: JSON.stringify(cfg), at: new Date().toISOString() });
}

export function clearNextcloud(): void {
  db.prepare("DELETE FROM settings WHERE id = 'nextcloud'").run();
}

export function checkNextcloudInput(url: string, username: string, password: string): string | null {
  if (!/^https?:\/\/[^\s]+$/.test(url.trim())) return 'Adresse muss mit http:// oder https:// beginnen';
  if (!username.trim()) return 'Benutzername fehlt';
  if (!password.trim()) return 'App-Passwort fehlt';
  return null;
}

/** Aufruf des Python-Dienstes; Fehlermeldungen des Dienstes werden durchgereicht. */
async function callTools<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${TOOLS_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (!res.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : `Fehler ${res.status}`;
    throw new Error(detail);
  }
  return data as T;
}

/** Prüft die Zugangsdaten am Nextcloud-Server; gibt die Kalendernamen zurück. */
export async function verifyNextcloud(cfg: NextcloudConfig): Promise<string[]> {
  const r = await callTools<{ calendars: string[] }>('/caldav/verify', cfg);
  return r.calendars;
}
