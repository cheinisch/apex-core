import { randomUUID } from 'node:crypto';
import ICAL from 'ical.js';
import { createDAVClient, type DAVCalendar, type DAVCalendarObject } from 'tsdav';
import { db } from './db.js';
import { appTimezone } from './timezone.js';

/*
 * Nextcloud-Anbindung über CalDAV: Termine (VEVENT) und Aufgaben (VTODO) aus allen Kalendern des Kontos.
 * Zugangsdaten (Benutzer, App-Passwort) liegen in einer eigenen Zeile `nextcloud` der Tabelle `settings`;
 * `GET /settings` liefert sie nicht aus, der Browser sieht nur Adresse und Benutzername.
 * Wiederkehrende Termine erscheinen mit ihrem ersten Termin, nicht als Einzelserien.
 */

export interface NextcloudConfig {
  url: string;
  username: string;
  password: string;
}

export interface NextcloudEvent {
  uid: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  calendar: string;
}

export interface NextcloudTask {
  uid: string;
  title: string;
  due: string | null;
  done: boolean;
  calendar: string;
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

/** Adresse eingeben: `https://cloud.example.de` genügt, der DAV-Pfad wird ergänzt. */
export function davServerUrl(input: string): string {
  const base = input.trim().replace(/\/+$/, '');
  return /remote\.php\/dav$/.test(base) ? base : `${base}/remote.php/dav`;
}

export function checkNextcloudInput(url: string, username: string, password: string): string | null {
  if (!/^https?:\/\/[^\s]+$/.test(url.trim())) return 'Adresse muss mit http:// oder https:// beginnen';
  if (!username.trim()) return 'Benutzername fehlt';
  if (!password.trim()) return 'App-Passwort fehlt';
  return null;
}

async function client(cfg: NextcloudConfig) {
  return createDAVClient({
    serverUrl: davServerUrl(cfg.url),
    credentials: { username: cfg.username, password: cfg.password },
    authMethod: 'Basic',
    defaultAccountType: 'caldav',
  });
}

function requireConfig(): NextcloudConfig {
  const cfg = nextcloudConfig();
  if (!cfg) throw new Error('Nextcloud ist nicht verbunden');
  return cfg;
}

/** Prüft die Zugangsdaten, indem die Kalender des Kontos abgefragt werden. */
export async function verifyNextcloud(cfg: NextcloudConfig): Promise<string[]> {
  const dav = await client(cfg);
  const cals = await dav.fetchCalendars();
  return cals.map((c) => String(c.displayName ?? 'Kalender'));
}

function hasComponent(cal: DAVCalendar, name: 'VEVENT' | 'VTODO'): boolean {
  const comps = (cal as { components?: string[] }).components;
  return !comps || comps.includes(name);
}

/** Zeit aus dem Chat: ohne Zeitzonenangabe gilt die eingestellte Zeitzone (Vorgabe Europe/Berlin). */
export function parseLocalTime(input: string, tz: string = appTimezone()): Date {
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(input)) return new Date(input);
  const asUtc = new Date(`${input}${input.length <= 10 ? 'T00:00:00' : ''}Z`).getTime();
  return new Date(asUtc - zoneOffsetMs(asUtc, tz));
}

function zoneOffsetMs(ms: number, tz: string): number {
  const v = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  const local = Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second);
  return local - Math.floor(ms / 1000) * 1000;
}

export async function listEvents(from: Date, to: Date): Promise<NextcloudEvent[]> {
  const dav = await client(requireConfig());
  const cals = (await dav.fetchCalendars()).filter((c) => hasComponent(c, 'VEVENT'));
  const out: NextcloudEvent[] = [];
  for (const cal of cals) {
    const objs = await dav.fetchCalendarObjects({
      calendar: cal,
      timeRange: { start: from.toISOString(), end: to.toISOString() },
    });
    for (const o of objs) {
      const comp = parseComponent(o);
      if (!comp) continue;
      for (const ve of comp.getAllSubcomponents('vevent')) {
        const ev = new ICAL.Event(ve);
        if (!ev.startDate) continue;
        out.push({
          uid: ev.uid,
          title: ev.summary || '(ohne Titel)',
          start: ev.startDate.toJSDate().toISOString(),
          end: ev.endDate ? ev.endDate.toJSDate().toISOString() : null,
          allDay: ev.startDate.isDate,
          location: ev.location || null,
          calendar: String(cal.displayName ?? 'Kalender'),
        });
      }
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}

function parseComponent(o: DAVCalendarObject): ICAL.Component | null {
  try {
    return o.data ? new ICAL.Component(ICAL.parse(o.data)) : null;
  } catch {
    return null;
  }
}

async function allTasks(dav: Awaited<ReturnType<typeof client>>) {
  const cals = (await dav.fetchCalendars()).filter((c) => hasComponent(c, 'VTODO'));
  const found: { cal: DAVCalendar; obj: DAVCalendarObject; vtodo: ICAL.Component; task: NextcloudTask }[] = [];
  for (const cal of cals) {
    const objs = await dav.fetchCalendarObjects({ calendar: cal });
    for (const obj of objs) {
      const comp = parseComponent(obj);
      if (!comp) continue;
      for (const vtodo of comp.getAllSubcomponents('vtodo')) {
        const status = String(vtodo.getFirstPropertyValue('status') ?? '').toUpperCase();
        const due = vtodo.getFirstPropertyValue('due') as ICAL.Time | null;
        found.push({
          cal,
          obj,
          vtodo,
          task: {
            uid: String(vtodo.getFirstPropertyValue('uid') ?? ''),
            title: String(vtodo.getFirstPropertyValue('summary') ?? '(ohne Titel)'),
            due: due ? due.toJSDate().toISOString() : null,
            done: status === 'COMPLETED',
            calendar: String(cal.displayName ?? 'Aufgaben'),
          },
        });
      }
    }
  }
  return found;
}

export async function listTasks(includeDone = false): Promise<NextcloudTask[]> {
  const dav = await client(requireConfig());
  return (await allTasks(dav))
    .map((f) => f.task)
    .filter((t) => includeDone || !t.done)
    .sort((a, b) => (a.due ?? '9999') < (b.due ?? '9999') ? -1 : 1);
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const day = (d: Date) => stamp(d).slice(0, 8);

function wrap(lines: string[]): string {
  return [...lines, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

export async function createEvent(input: { title: string; start: Date; end: Date; allDay?: boolean; location?: string }) {
  const dav = await client(requireConfig());
  const cals = (await dav.fetchCalendars()).filter((c) => hasComponent(c, 'VEVENT'));
  const cal = cals[0];
  if (!cal) throw new Error('Kein Kalender gefunden, der Termine aufnehmen kann');
  const uid = randomUUID();
  const dt = input.allDay
    ? [`DTSTART;VALUE=DATE:${day(input.start)}`, `DTEND;VALUE=DATE:${day(new Date(input.end.getTime()))}`]
    : [`DTSTART:${stamp(input.start)}`, `DTEND:${stamp(input.end)}`];
  const ics = wrap([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apex//DE', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${stamp(new Date())}`, ...dt, `SUMMARY:${esc(input.title)}`,
    ...(input.location ? [`LOCATION:${esc(input.location)}`] : []), 'END:VEVENT',
  ]);
  const res = await dav.createCalendarObject({ calendar: cal, iCalString: ics, filename: `${uid}.ics` });
  if (!res.ok) throw new Error(`Nextcloud antwortet mit ${res.status}`);
  return { uid, calendar: String(cal.displayName ?? 'Kalender') };
}

export async function createTask(input: { title: string; due?: Date }) {
  const dav = await client(requireConfig());
  const cals = (await dav.fetchCalendars()).filter((c) => hasComponent(c, 'VTODO'));
  const cal = cals[0];
  if (!cal) throw new Error('Kein Kalender gefunden, der Aufgaben aufnehmen kann');
  const uid = randomUUID();
  const ics = wrap([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apex//DE', 'BEGIN:VTODO',
    `UID:${uid}`, `DTSTAMP:${stamp(new Date())}`, `SUMMARY:${esc(input.title)}`, 'STATUS:NEEDS-ACTION',
    ...(input.due ? [`DUE:${stamp(input.due)}`] : []), 'END:VTODO',
  ]);
  const res = await dav.createCalendarObject({ calendar: cal, iCalString: ics, filename: `${uid}.ics` });
  if (!res.ok) throw new Error(`Nextcloud antwortet mit ${res.status}`);
  return { uid, calendar: String(cal.displayName ?? 'Aufgaben') };
}

/** Markiert eine Aufgabe als erledigt (über ihre UID). */
export async function completeTask(uid: string): Promise<NextcloudTask> {
  const dav = await client(requireConfig());
  const found = (await allTasks(dav)).find((f) => f.task.uid === uid);
  if (!found) throw new Error('Aufgabe nicht gefunden');
  const comp = parseComponent(found.obj);
  const vtodo = comp?.getFirstSubcomponent('vtodo');
  if (!comp || !vtodo) throw new Error('Aufgabe ist nicht lesbar');
  vtodo.updatePropertyWithValue('status', 'COMPLETED');
  vtodo.updatePropertyWithValue('percent-complete', 100);
  vtodo.updatePropertyWithValue('completed', ICAL.Time.fromJSDate(new Date(), true));
  const res = await dav.updateCalendarObject({
    calendarObject: { ...found.obj, data: comp.toString() },
  });
  if (!res.ok) throw new Error(`Nextcloud antwortet mit ${res.status}`);
  return { ...found.task, done: true };
}
