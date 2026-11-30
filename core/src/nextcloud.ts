import { db } from './db.js';

/*
 * Nextcloud-Konfiguration im Core: Zugangsdaten (Adresse, Benutzer, App-Passwort) liegen in einer eigenen
 * Zeile `nextcloud` der Tabelle `settings`; `GET /settings` liefert sie nicht aus.
 * Die eigentliche Arbeit (Termine und Aufgaben über CalDAV, Notizen über die Notes-API) erledigt der Python-Dienst `tools/`
 * (app/caldav_client.py, app/notes_client.py, Agent in app/calendar_agent.py). Der Core reicht die Zugangsdaten nur durch.
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

/** Freigabe eines Kalenders bzw. einer Aufgabenliste: lesen und/oder schreiben. Ohne Eintrag ist nichts erlaubt. */
export interface CalendarPerm {
  read: boolean;
  write: boolean;
}

/** Freigaben je Kalender-Kennung (DAV-Pfad); `events` = Kalender, `tasks` = Aufgabenlisten. */
export interface NextcloudAccess {
  events: Record<string, CalendarPerm>;
  tasks: Record<string, CalendarPerm>;
}

export interface NextcloudConfig {
  url: string;
  username: string;
  password: string;
  access: NextcloudAccess;
}

export interface CalendarRow {
  id: string;
  name: string;
}

export const MAX_ACCESS_ENTRIES = 200;

function cleanAccess(raw: unknown): NextcloudAccess {
  const out: NextcloudAccess = { events: {}, tasks: {} };
  if (!raw || typeof raw !== 'object') return out;
  for (const kind of ['events', 'tasks'] as const) {
    const m = (raw as Record<string, unknown>)[kind];
    if (!m || typeof m !== 'object') continue;
    for (const [id, p] of Object.entries(m as Record<string, unknown>)) {
      const perm = p as Partial<CalendarPerm> | null;
      const read = perm?.read === true;
      const write = perm?.write === true;
      if (read || write) out[kind][id] = { read, write };
    }
  }
  return out;
}

export function nextcloudConfig(): NextcloudConfig | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'nextcloud'").get() as { data: string } | undefined;
  if (!row) return null;
  try {
    const c = JSON.parse(row.data) as Partial<NextcloudConfig>;
    return c.url && c.username && c.password
      ? { url: c.url, username: c.username, password: c.password, access: cleanAccess(c.access) }
      : null;
  } catch {
    return null;
  }
}

/** Speichert die Zugangsdaten; bestehende Freigaben bleiben erhalten, wenn Adresse und Benutzer gleich sind. */
export function saveNextcloud(cfg: Omit<NextcloudConfig, 'access'>): void {
  const old = nextcloudConfig();
  const same = old && old.url === cfg.url && old.username === cfg.username;
  writeConfig({ ...cfg, access: same ? old.access : { events: {}, tasks: {} } });
}

function writeConfig(cfg: NextcloudConfig): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('nextcloud', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data: JSON.stringify(cfg), at: new Date().toISOString() });
}

/** Setzt die Freigabe eines Kalenders; beides aus entfernt den Eintrag. Gibt die neue Freigabe zurück. */
export function setCalendarAccess(kind: 'events' | 'tasks', id: string, perm: CalendarPerm): CalendarPerm | null {
  const cfg = nextcloudConfig();
  if (!cfg) return null;
  if (perm.read || perm.write) {
    if (!cfg.access[kind][id] && Object.keys(cfg.access[kind]).length >= MAX_ACCESS_ENTRIES) {
      throw new Error('Zu viele freigegebene Kalender');
    }
    cfg.access[kind][id] = perm;
  } else {
    delete cfg.access[kind][id];
  }
  writeConfig(cfg);
  return perm;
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

/** Alle Kalender und Aufgabenlisten des Kontos, jeweils mit der gespeicherten Freigabe. */
export async function listNextcloudCalendars(
  cfg: NextcloudConfig,
): Promise<{ events: (CalendarRow & CalendarPerm)[]; tasks: (CalendarRow & CalendarPerm)[] }> {
  const r = await callTools<{ events: CalendarRow[]; tasks: CalendarRow[] }>('/caldav/calendars', cfg);
  const withPerm = (kind: 'events' | 'tasks') =>
    r[kind].map((c) => ({ ...c, read: cfg.access[kind][c.id]?.read === true, write: cfg.access[kind][c.id]?.write === true }));
  return { events: withPerm('events'), tasks: withPerm('tasks') };
}

/** Prüft die Zugangsdaten am Nextcloud-Server; gibt die Kalendernamen zurück. */
export async function verifyNextcloud(cfg: { url: string; username: string; password: string }): Promise<string[]> {
  const r = await callTools<{ calendars: string[] }>('/caldav/verify', { url: cfg.url, username: cfg.username, password: cfg.password });
  return r.calendars;
}

/** Termin aus den freigegebenen Kalendern (Zeiten als ISO-Text mit Versatz in der Zeitzone des Nutzers). */
export interface AgendaEvent {
  uid: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  calendar: string;
}

/** Termine im Zeitraum aus allen zum Lesen freigegebenen Kalendern. `start`/`end` ohne Versatz gelten in `tz`. */
export async function listNextcloudEvents(cfg: NextcloudConfig, start: string, end: string, tz: string): Promise<AgendaEvent[]> {
  const r = await callTools<{ events: AgendaEvent[] }>('/caldav/events', { cfg, tz, start, end });
  return r.events;
}

/** Offene Aufgabe (VTODO) aus den zum Lesen freigegebenen Nextcloud-Aufgabenlisten. */
export interface AgendaTask {
  uid: string;
  title: string;
  due: string | null;
  dueText: string | null;
  done: boolean;
  calendar: string;
}

/** Offene Aufgaben aus allen zum Lesen freigegebenen Aufgabenlisten (nach Fälligkeit, ohne Termin zuletzt); mit `listId` nur aus dieser Liste, sonst ohne die Listen in `excludeIds`. */
export async function listNextcloudTasks(cfg: NextcloudConfig, tz: string, listId?: string, excludeIds: string[] = []): Promise<AgendaTask[]> {
  const r = await callTools<{ tasks: AgendaTask[] }>('/caldav/tasks', { cfg, tz, include_done: false, ...(listId ? { list_id: listId } : excludeIds.length ? { exclude_ids: excludeIds } : {}) });
  return r.tasks;
}

/** Markiert eine Nextcloud-Aufgabe als erledigt (nur in Listen mit Schreibfreigabe). */
export async function completeNextcloudTask(cfg: NextcloudConfig, uid: string, tz: string): Promise<void> {
  await callTools('/caldav/tasks/complete', { cfg, tz, uid });
}

/** Löscht eine Nextcloud-Aufgabe (nur in Listen mit Schreibfreigabe). */
export async function deleteNextcloudTask(cfg: NextcloudConfig, uid: string): Promise<void> {
  await callTools('/caldav/tasks/delete', { cfg, tz: 'UTC', uid });
}
