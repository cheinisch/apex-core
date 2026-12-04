import { randomUUID } from 'node:crypto';
import { listSessions } from './auth.js';
import { db } from './db.js';
import { sendPush, type PushResult } from './push.js';
import { assistantName } from './settingsStore.js';
import { sendTelegram, telegramConfig } from './telegram.js';

/**
 * Kommunikation: wie Apex den Nutzer erreicht. Drei Kanäle:
 *  - `telegram`: Nachricht des Bots (Zugangsdaten in `telegram.ts`).
 *  - `web`: Meldungsliste in der Web-Oberfläche.
 *  - `app`: dieselbe Meldungsliste, von der Android-App abgerufen (`GET /notifications?channel=app`).
 *    Ist Push eingerichtet (`push.ts`, Firebase Cloud Messaging), geht die Meldung zusätzlich als Push aufs Gerät,
 *    außer bei niedriger Priorität. Push ist best effort: Fehler stehen nur im Log, die Liste bleibt die Wahrheit.
 * Jede Zustellung wird in der Tabelle `notifications` festgehalten (das ist auch das Protokoll für den Comm-Agenten).
 * Fällt Telegram aus oder ist nicht verbunden, geht eine Meldung, die sonst nirgends ankäme, in die Web-Liste (Rückfall).
 */

export const CHANNELS = ['telegram', 'web', 'app'] as const;
export type Channel = (typeof CHANNELS)[number];
export const PRIORITIES = ['low', 'normal', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

/**
 * Meldungen, die Apex von sich aus schickt (Agenten, fällige Aufgaben, Preise, Briefing, wichtige Mails), gehen immer
 * auch an Browser (Web-Liste) und Smartphone (App), egal welche Kanäle gewählt sind. Telegram bleibt Sache der Auswahl.
 */
const ALWAYS_PHONE_AND_BROWSER = new Set(['agent', 'task', 'price', 'briefing', 'mail']);

export const TITLE_MAX = 80;
export const TEXT_MAX = 4000;
const KEEP = 200; // so viele Meldungen bleiben gespeichert

export interface Notification {
  id: string;
  createdAt: string;
  kind: string;
  priority: Priority;
  title: string;
  text: string;
  channels: Channel[];
  /** Ergebnis des Telegram-Versands; `null`, wenn Telegram nicht gewählt war. */
  telegram: 'sent' | 'failed' | 'skipped' | null;
  error: string | null;
  read: boolean;
  /** Gespräch, aus dem bzw. zu dem die Meldung stammt; ein Klick öffnet es. */
  conversationId: string | null;
}

interface Row {
  id: string;
  created_at: string;
  kind: string;
  priority: string;
  title: string;
  body: string;
  channels: string;
  telegram: string | null;
  error: string | null;
  read_at: string | null;
  conversation_id: string | null;
}

function toNotification(r: Row): Notification {
  let channels: Channel[] = [];
  try {
    const parsed = JSON.parse(r.channels) as unknown;
    channels = Array.isArray(parsed) ? parsed.filter((c): c is Channel => CHANNELS.includes(c as Channel)) : [];
  } catch {
    // beschädigte Zeile: ohne Kanäle anzeigen
  }
  return {
    id: r.id,
    createdAt: r.created_at,
    kind: r.kind,
    priority: PRIORITIES.includes(r.priority as Priority) ? (r.priority as Priority) : 'normal',
    title: r.title,
    text: r.body,
    channels,
    telegram: r.telegram === 'sent' || r.telegram === 'failed' || r.telegram === 'skipped' ? r.telegram : null,
    error: r.error,
    read: r.read_at !== null,
    conversationId: r.conversation_id,
  };
}

export interface ChannelStatus {
  telegram: { connected: boolean; bot: string | null };
  web: { sessions: number };
  app: { connected: boolean; lastSeen: string | null };
}

/** Stand der Kanäle. Telegram gilt als verbunden, wenn Token und Chat gespeichert sind (nicht live geprüft). */
export function channelStatus(): ChannelStatus {
  const tg = telegramConfig();
  const sessions = listSessions(null);
  const apps = sessions.filter((s) => s.client === 'app');
  const lastSeen = apps.map((s) => s.lastUsed).sort().at(-1) ?? null;
  return {
    telegram: { connected: !!tg, bot: tg?.botName ?? null },
    web: { sessions: sessions.filter((s) => s.client === 'web').length },
    app: { connected: apps.length > 0, lastSeen },
  };
}

export interface DeliverInput {
  title: string;
  text: string;
  priority?: Priority;
  channels?: Channel[];
  kind?: string;
  conversationId?: string;
  /** Genau diese Kanäle (vom Nutzer im Ablauf gewählt), ohne die automatische Ergänzung um Web und App. */
  exact?: boolean;
}

export interface DeliverResult extends Notification {
  /** Wahr, wenn die Meldung in die Web-Liste umgeleitet wurde, weil Telegram sie nicht zustellen konnte. */
  fallback: boolean;
  /** Ergebnis des Push ans Smartphone; `null`, wenn keiner versucht wurde. */
  push: PushResult | null;
}

export function cleanPriority(value: unknown): Priority {
  return PRIORITIES.includes(value as Priority) ? (value as Priority) : 'normal';
}

export function cleanChannels(value: unknown): Channel[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.filter((c): c is Channel => CHANNELS.includes(c as Channel));
  return list.length ? [...new Set(list)] : null;
}

/** Stellt eine Meldung zu und hält sie fest. Wirft nur bei ungültiger Eingabe, Telegram-Fehler werden im Ergebnis gemeldet. */
export async function deliver(input: DeliverInput): Promise<DeliverResult> {
  const title = input.title.trim().slice(0, TITLE_MAX);
  const text = input.text.trim().slice(0, TEXT_MAX);
  if (!title || !text) throw new Error('Titel und Text sind nötig');
  const priority = cleanPriority(input.priority);
  let channels = cleanChannels(input.channels) ?? [...CHANNELS];
  // Niedrige Priorität stört nicht: nur die Liste, kein Telegram.
  if (priority === 'low') channels = channels.filter((c) => c !== 'telegram');
  if (channels.length === 0) channels = ['web'];
  if (!input.exact && ALWAYS_PHONE_AND_BROWSER.has(input.kind ?? '')) channels = [...new Set<Channel>([...channels, 'web', 'app'])];

  let telegram: Notification['telegram'] = null;
  let error: string | null = null;
  if (channels.includes('telegram')) {
    if (!telegramConfig()) {
      telegram = 'skipped';
      error = 'Telegram ist nicht verbunden';
    } else {
      try {
        await sendTelegram(`${priority === 'high' ? '‼️ ' : ''}${title}\n\n${text}`);
        telegram = 'sent';
      } catch (e) {
        telegram = 'failed';
        error = (e as Error).message.slice(0, 300);
      }
    }
  }

  // Rückfall: kam die Meldung über Telegram nicht an und wäre sonst nirgends sichtbar, kommt sie in die Web-Liste.
  const fallback = telegram !== null && telegram !== 'sent' && !channels.includes('web') && !channels.includes('app');
  if (fallback) channels = [...channels, 'web'];

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const conversationId = input.conversationId ?? null;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO notifications (id, created_at, kind, priority, title, body, channels, telegram, error, conversation_id)
       VALUES (@id, @createdAt, @kind, @priority, @title, @body, @channels, @telegram, @error, @conversationId)`,
    ).run({ id, createdAt, kind: (input.kind ?? 'message').slice(0, 40), priority, title, body: text, channels: JSON.stringify(channels), telegram, error, conversationId });
    db.prepare(
      'DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY created_at DESC LIMIT ?)',
    ).run(KEEP);
  })();

  let push: PushResult | null = null;
  if (channels.includes('app') && priority !== 'low') {
    try {
      // Am Handy soll erkennbar sein, wer sich meldet.
      const name = assistantName();
      const pushTitle = title.startsWith(name) ? title : `${name}: ${title}`;
      push = await sendPush({ title: pushTitle, body: text.slice(0, 500), priority: 'high', data: { id, kind: input.kind ?? 'message', priority, ...(conversationId ? { conversationId } : {}) } });
    } catch (e) {
      push = { sent: 0, failed: 0, skipped: null, error: (e as Error).message.slice(0, 300) };
    }
    const problem = push.skipped ?? push.error;
    if (problem) console.warn(`Push: ${push.sent} zugestellt, ${push.failed} fehlgeschlagen (${problem})`);
  }

  return { id, createdAt, kind: input.kind ?? 'message', priority, title, text, channels, telegram, error, read: false, conversationId, fallback, push };
}

/** Meldungen, neueste zuerst. `channel` zeigt nur Meldungen, die für diesen Kanal bestimmt waren. */
export function listNotifications(opts: { channel?: Channel; unread?: boolean; limit?: number } = {}): { items: Notification[]; unread: number } {
  const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 30)));
  const all = (db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?').all(KEEP) as Row[]).map(toNotification);
  const forChannel = opts.channel ? all.filter((n) => n.channels.includes(opts.channel as Channel)) : all;
  const unread = forChannel.filter((n) => !n.read).length;
  return { items: (opts.unread ? forChannel.filter((n) => !n.read) : forChannel).slice(0, limit), unread };
}

export function markRead(id: string): boolean {
  return db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL').run(new Date().toISOString(), id).changes > 0;
}

export function markAllRead(): number {
  return db.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(new Date().toISOString()).changes;
}
