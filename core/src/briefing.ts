import { randomUUID } from 'node:crypto';
import { BRIEFING_AGENTS, BRIEFING_GOAL, BRIEFING_STYLE, runSupervisor } from './agents/supervisor.js';
import { weatherBlock } from './cards.js';
import { deliver } from './comm.js';
import { db } from './db.js';
import { readSettings } from './settingsStore.js';
import { appTimezone } from './timezone.js';

/*
 * Tägliches Morgen-Briefing (Einstellungen `briefingEnabled`, `briefingTime` "HH:MM" in `settings.timezone`).
 * Jeder Lauf bekommt einen eigenen Chat mit Text und Wetterkarte; gemeldet wird an Web und App.
 */

/** So lange nach der Uhrzeit wird ein verpasstes Briefing (Core war aus) noch nachgeholt. */
const CATCH_UP_MINUTES = 120;
const STATE_ID = 'briefingState';

/** Datum und Minuten seit Mitternacht in der Zeitzone des Nutzers. */
function localNow(now: Date): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: appTimezone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Kennung des jetzt fälligen Laufs (`Datum Uhrzeit`) oder `null`. Mit der Uhrzeit in der Kennung läuft nach einer
 * Änderung der Zeit am selben Tag noch einmal ein Briefing (praktisch zum Testen).
 */
export function dueBriefing(now: Date, lastRun: string): string | null {
  const s = readSettings();
  if (s.briefingEnabled !== true) return null;
  const time = typeof s.briefingTime === 'string' ? s.briefingTime : '07:00';
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) return null;
  const { date, minutes } = localNow(now);
  const late = minutes - (Number(m[1]) * 60 + Number(m[2]));
  const key = `${date} ${time}`;
  return late >= 0 && late <= CATCH_UP_MINUTES && key !== lastRun ? key : null;
}

/** Legt den Chat des Tages an, schreibt die Antwort hinein und meldet sie. */
async function publish(text: string, chat: string, ok: boolean): Promise<void> {
  const day = new Intl.DateTimeFormat('de-DE', { timeZone: appTimezone(), weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date());
  const id = randomUUID();
  const at = new Date().toISOString();
  db.prepare('INSERT INTO conversations (id, title, created_at) VALUES (?, ?, ?)').run(id, `Morgen-Briefing ${day}`, at);
  db.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(randomUUID(), id, chat, at);
  await deliver({
    title: ok ? 'Morgen-Briefing' : 'Morgen-Briefing fehlgeschlagen',
    text: text.slice(0, 3500),
    kind: 'briefing',
    channels: ['web', 'app'],
    conversationId: id,
  });
}

export async function runDailyBriefing(): Promise<void> {
  try {
    const result = await runSupervisor(BRIEFING_GOAL, { agents: BRIEFING_AGENTS, style: BRIEFING_STYLE });
    const text = result.answer.trim();
    if (!text) throw new Error('Das Modell hat nichts geantwortet');
    const places = new Map((result.cards?.weather ?? []).map((c) => [c.place, c]));
    await publish(text, [text, ...[...places.values()].map(weatherBlock)].join('\n\n'), true);
  } catch (e) {
    const reason = `Das Briefing konnte nicht erstellt werden: ${(e as Error).message.slice(0, 300)}`;
    await publish(reason, reason, false);
  }
}

async function tick(): Promise<void> {
  const row = db.prepare('SELECT data FROM settings WHERE id = ?').get(STATE_ID) as { data: string } | undefined;
  const key = dueBriefing(new Date(), row?.data ?? '');
  if (!key) return;
  // Vor dem Lauf merken: Er dauert Minuten und darf weder doppelt noch in einer Schleife starten.
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).run(STATE_ID, key, new Date().toISOString());
  await runDailyBriefing();
}

export function startBriefing(): void {
  setInterval(() => void tick().catch((e) => console.warn(`Morgen-Briefing fehlgeschlagen: ${(e as Error).message}`)), 30_000).unref();
}
