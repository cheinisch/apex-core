import { randomUUID } from 'node:crypto';
import { deliver } from './comm.js';
import { db } from './db.js';
import type { ToolDef } from './ollama.js';
import { stockBlock, weatherBlock } from './cards.js';
import { runSupervisor } from './agents/supervisor.js';
import { trackTask } from './taskRuns.js';
import { appTimezone } from './timezone.js';

/**
 * Zeitversetzte Nachrichten aus dem Chat („schick mir in 5 Minuten ein Hallo“): zur Zeit genau diesen Text an Web und
 * App senden und in das Gespräch schreiben. Anders als eine Aufgabe, die nur „Aufgabe fällig“ meldet.
 */

const INTERVAL_MS = 10_000;
const MAX_MINUTES = 525_600;

/** Sendeauftrag mit späterem Zeitpunkt: darf nicht sofort verschickt oder nur als Aufgabe angelegt werden. */
const LATER = /\bin\s+(\d+|einer|einem|zwei|drei|fünf|zehn)\s+(sekunden?|minuten?|stunden?|tagen?)\b|\bum\s+\d{1,2}([:.]\d{2}|\s*uhr)/i;
const SEND = /\b(schick|schicke|schicken|send|sende|senden)\b/i;
export const isDelayedSend = (text: string): boolean => SEND.test(text) && LATER.test(text);

/** „Prüfe in einer Stunde …“: dafür reicht kein fester Text, der Auftrag muss ausgeführt werden. */
const WORK = /\b(prüf|check|schau|sieh|frag|such|recherchier|ermittl|fass|lies|informier)/i;
export const isDelayedWork = (text: string): boolean => WORK.test(text) && LATER.test(text);

export const SCHEDULE_TASK_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'schedule_task',
    description:
      'Einen Auftrag SPÄTER ausführen und das Ergebnis an den Nutzer senden („prüfe in einer Stunde das Wetter“, „sag mir um 18 Uhr, ob es Warnungen gibt“). ' +
      'Immer, wenn zur Zeit erst etwas nachgesehen werden muss. Kann nur lesen (Wetter, Himmel, Warnungen, Nachrichten, Aktien, Termine, Aufgaben, Projekte, Postfach).',
    parameters: {
      type: 'object',
      properties: {
        instruction: { type: 'string', description: 'Was dann zu tun ist, mit Ort usw., aber ohne Zeitangabe, z. B. "Wie ist das Wetter in Geisenheim?"' },
        inMinutes: { type: 'number', description: 'Bei relativen Angaben: Minuten ab jetzt' },
        at: { type: 'string', description: 'Bei Uhrzeiten: ISO-Zeitpunkt mit Zeitzone. Weglassen, wenn inMinutes gesetzt ist.' },
        times: { type: 'array', items: { type: 'string' }, description: 'Für tägliche Wiederholung: Uhrzeiten als "HH:MM" in Ortszeit, z. B. ["09:00","12:00"]. Dann auch until setzen; inMinutes und at weglassen.' },
        until: { type: 'string', description: 'Für tägliche Wiederholung: letzter Tag als "YYYY-MM-DD" (höchstens 60 Tage ab heute). Ein einziger Aufruf legt alle Zeitpunkte an.' },
      },
      required: ['instruction'],
    },
  },
};

export const SCHEDULE_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'schedule_message',
    description:
      'Eine Nachricht SPÄTER an den Nutzer (Handy und Web) senden („schick mir in 5 Minuten ein Hallo“, „sende mir um 18 Uhr …“). ' +
      'Nur für feste Texte; muss dann erst etwas geprüft werden, nutze schedule_task. Nicht für Aufgaben und nicht für sofortiges Senden.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description:
            'Nur der Wortlaut der Nachricht, ohne Empfänger, Gerät oder Zeitangabe. „Schick in 5 Minuten ein Hallo an die Android App“ → "Hallo"',
        },
        inMinutes: { type: 'number', description: 'Bei relativen Angaben: Minuten ab jetzt' },
        at: { type: 'string', description: 'Bei Uhrzeiten: ISO-Zeitpunkt mit Zeitzone. Weglassen, wenn inMinutes gesetzt ist.' },
      },
      required: ['text'],
    },
  },
};

/** UTC-Zeitpunkt für Datum und Uhrzeit in der Zeitzone `tz`. */
function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return guess - (Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - guess);
}

const MAX_REPEATS = 100;

/** Tägliche Wiederholung: jede Uhrzeit in `times` an jedem Tag von heute bis `until`, nur Zukunft. */
function scheduleDaily(text: string, times: unknown[], until: string, conversationId: string): string {
  const tz = appTimezone();
  const clocks = times.map((t) => /^(\d{1,2}):(\d{2})$/.exec(String(t).trim())).filter((x): x is RegExpExecArray => !!x);
  const end = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until);
  if (!clocks.length || clocks.some((c) => Number(c[1]) > 23 || Number(c[2]) > 59) || !end) {
    return JSON.stringify({ error: 'times als "HH:MM" und until als "YYYY-MM-DD" angeben' });
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).split('-').map(Number);
  const first = Date.UTC(today[0], today[1] - 1, today[2]);
  const last = Date.UTC(Number(end[1]), Number(end[2]) - 1, Number(end[3]));
  if (last < first || last - first > 60 * 86_400_000) return JSON.stringify({ error: 'until muss zwischen heute und 60 Tagen später liegen' });
  const due: number[] = [];
  for (let day = first; day <= last; day += 86_400_000) {
    const d = new Date(day);
    for (const c of clocks) {
      const at = zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), Number(c[1]), Number(c[2]), tz);
      if (at > Date.now()) due.push(at);
    }
  }
  if (!due.length) return JSON.stringify({ error: `Keine Zeitpunkte in der Zukunft; jetzt ist ${new Date().toISOString()}` });
  if (due.length > MAX_REPEATS) return JSON.stringify({ error: `Höchstens ${MAX_REPEATS} Zeitpunkte je Auftrag` });
  const ins = db.prepare('INSERT INTO scheduled_messages (id, conversation_id, body, due_at, kind) VALUES (?, ?, ?, ?, ?)');
  db.transaction(() => { for (const t of due.sort((a, b) => a - b)) ins.run(randomUUID(), conversationId, text, new Date(t).toISOString(), 'task'); })();
  const fmt = (t: number) => new Intl.DateTimeFormat('de-DE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(t);
  return JSON.stringify({ status: 'geplant', anzahl: due.length, erster: fmt(due[0]), letzter: fmt(due[due.length - 1]), text });
}

export function scheduleMessage(args: Record<string, unknown>, conversationId: string, kind: 'text' | 'task' = 'text'): string {
  const text = String((kind === 'task' ? args.instruction : args.text) ?? '').trim().slice(0, 4000);
  if (!text) return JSON.stringify({ error: 'kein Text angegeben' });
  if (kind === 'task' && Array.isArray(args.times) && typeof args.until === 'string') {
    return scheduleDaily(text, args.times, args.until.trim(), conversationId);
  }
  const minutes = Number(args.inMinutes);
  const at = typeof args.at === 'string' ? args.at.trim() : '';
  let due: number;
  if (Number.isFinite(minutes) && minutes > 0) due = Date.now() + minutes * 60_000;
  else if (/(Z|[+-]\d{2}:?\d{2})$/.test(at)) due = Date.parse(at);
  else return JSON.stringify({ error: 'inMinutes oder at (mit Zeitzone) angeben' });
  if (!(due > Date.now() && due <= Date.now() + MAX_MINUTES * 60_000)) {
    return JSON.stringify({ error: `Zeitpunkt liegt nicht in der Zukunft (höchstens ein Jahr); jetzt ist ${new Date().toISOString()}` });
  }
  db.prepare('INSERT INTO scheduled_messages (id, conversation_id, body, due_at, kind) VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(),
    conversationId,
    text,
    new Date(due).toISOString(),
    kind,
  );
  const when = new Intl.DateTimeFormat('de-DE', { timeZone: appTimezone(), dateStyle: 'short', timeStyle: 'short' }).format(due);
  return JSON.stringify({ status: 'geplant', text, zeitpunkt: when });
}

/** Schreibt das Ergebnis ins Gespräch und meldet es an Web und App. */
async function send(conversationId: string, title: string, text: string, cards: string[] = []): Promise<void> {
  // Wurde das Gespräch inzwischen gelöscht, geht die Nachricht trotzdem raus, nur ohne Chat.
  const exists = !!db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(conversationId);
  if (exists) {
    db.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(
      randomUUID(),
      conversationId,
      [`📨 ${text}`, ...cards].join('\n\n'),
      new Date().toISOString(),
    );
  }
  await deliver({ title, text: text.slice(0, 3500), kind: 'agent', channels: ['web', 'app'], conversationId: exists ? conversationId : undefined });
}

const TASK_STYLE =
  'Dies ist ein früher geplanter Auftrag, sein Zeitpunkt ist jetzt erreicht. Starte immer die nötigen Arbeiter und ' +
  'antworte nur mit dem Ergebnis, kurz und ohne Rückfragen.';

/** Führt einen Auftrag über den Supervisor aus (Python, liest nur) und sendet das Ergebnis oder den Fehlergrund. */
async function execute(row: { conversation_id: string; body: string }): Promise<void> {
  let title = 'Geplanter Auftrag';
  let text: string;
  const cards: string[] = []; // nur für den Chat, nicht für die Meldung
  try {
    const result = await runSupervisor(row.body, { style: TASK_STYLE });
    // Ohne gelaufene Quelle wäre die Antwort nur geraten.
    if (!result.steps.some((s) => s.ok)) {
      throw new Error(result.steps.find((s) => s.error)?.error ?? 'Dafür wurde keine Datenquelle abgefragt');
    }
    if (!result.answer.trim()) throw new Error('Das Modell hat nichts geantwortet');
    text = result.answer.trim();
    // Fragen mehrere Arbeiter denselben Ort ab, reicht eine Karte.
    const places = new Map((result.cards?.weather ?? []).map((c) => [c.place, c]));
    cards.push(...[...places.values()].map(weatherBlock));
    if (result.cards?.stocks.length) cards.push(stockBlock(result.cards.stocks));
  } catch (e) {
    title = 'Geplanter Auftrag fehlgeschlagen';
    text = `„${row.body}“ konnte nicht ausgeführt werden: ${(e as Error).message.slice(0, 300)}`;
  }
  await send(row.conversation_id, title, text, cards);
}

/**
 * Sendet fällige Nachrichten und startet fällige Aufträge. Der Eintrag wird vorher gelöscht, damit nichts doppelt
 * passiert. Aufträge laufen nebenher, damit ein langsames Modell andere Nachrichten nicht aufhält.
 */
export async function sendDueMessages(now = Date.now()): Promise<void> {
  const rows = db
    .prepare('SELECT id, conversation_id, body, kind FROM scheduled_messages WHERE due_at <= ? ORDER BY due_at')
    .all(new Date(now).toISOString()) as { id: string; conversation_id: string; body: string; kind: string }[];
  const warn = (e: unknown) => console.warn(`Geplante Nachricht fehlgeschlagen: ${(e as Error).message}`);
  for (const row of rows) {
    if (db.prepare('DELETE FROM scheduled_messages WHERE id = ?').run(row.id).changes === 0) continue;
    if (row.kind === 'task') void trackTask(row.body, () => execute(row)).catch(warn);
    else await send(row.conversation_id, 'Nachricht', row.body).catch(warn);
  }
}

export function startScheduledMessages(): void {
  setInterval(() => void sendDueMessages().catch((e) => console.warn(`Geplante Nachrichten: ${(e as Error).message}`)), INTERVAL_MS);
}
