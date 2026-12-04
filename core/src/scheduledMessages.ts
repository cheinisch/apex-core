import { randomUUID } from 'node:crypto';
import { deliver } from './comm.js';
import { db } from './db.js';
import type { ToolDef } from './ollama.js';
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

export const SCHEDULE_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'schedule_message',
    description:
      'Eine Nachricht SPÄTER an den Nutzer (Handy und Web) senden („schick mir in 5 Minuten ein Hallo“, „sende mir um 18 Uhr …“). ' +
      'Nicht für Aufgaben und nicht für sofortiges Senden.',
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

export function scheduleMessage(args: Record<string, unknown>, conversationId: string): string {
  const text = String(args.text ?? '').trim().slice(0, 4000);
  if (!text) return JSON.stringify({ error: 'kein Text angegeben' });
  const minutes = Number(args.inMinutes);
  const at = typeof args.at === 'string' ? args.at.trim() : '';
  let due: number;
  if (Number.isFinite(minutes) && minutes > 0) due = Date.now() + minutes * 60_000;
  else if (/(Z|[+-]\d{2}:?\d{2})$/.test(at)) due = Date.parse(at);
  else return JSON.stringify({ error: 'inMinutes oder at (mit Zeitzone) angeben' });
  if (!(due > Date.now() && due <= Date.now() + MAX_MINUTES * 60_000)) {
    return JSON.stringify({ error: `Zeitpunkt liegt nicht in der Zukunft (höchstens ein Jahr); jetzt ist ${new Date().toISOString()}` });
  }
  db.prepare('INSERT INTO scheduled_messages (id, conversation_id, body, due_at) VALUES (?, ?, ?, ?)').run(
    randomUUID(),
    conversationId,
    text,
    new Date(due).toISOString(),
  );
  const when = new Intl.DateTimeFormat('de-DE', { timeZone: appTimezone(), dateStyle: 'short', timeStyle: 'short' }).format(due);
  return JSON.stringify({ status: 'geplant', text, zeitpunkt: when });
}

/** Sendet fällige Nachrichten. Der Eintrag wird vorher gelöscht, damit nichts doppelt ankommt. */
export async function sendDueMessages(now = Date.now()): Promise<void> {
  const rows = db
    .prepare('SELECT id, conversation_id, body FROM scheduled_messages WHERE due_at <= ? ORDER BY due_at')
    .all(new Date(now).toISOString()) as { id: string; conversation_id: string; body: string }[];
  for (const row of rows) {
    if (db.prepare('DELETE FROM scheduled_messages WHERE id = ?').run(row.id).changes === 0) continue;
    try {
      // Wurde das Gespräch inzwischen gelöscht, geht die Nachricht trotzdem raus, nur ohne Chat.
      const exists = !!db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(row.conversation_id);
      if (exists) {
        db.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(
          randomUUID(),
          row.conversation_id,
          `📨 ${row.body}`,
          new Date().toISOString(),
        );
      }
      await deliver({ title: 'Nachricht', text: row.body, kind: 'agent', channels: ['web', 'app'], conversationId: exists ? row.conversation_id : undefined });
    } catch (e) {
      console.warn(`Geplante Nachricht fehlgeschlagen: ${(e as Error).message}`);
    }
  }
}

export function startScheduledMessages(): void {
  setInterval(() => void sendDueMessages().catch((e) => console.warn(`Geplante Nachrichten: ${(e as Error).message}`)), INTERVAL_MS);
}
