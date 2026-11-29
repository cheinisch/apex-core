import { db } from './db.js';
import { mailConfig } from './mail.js';
import { ollamaUrl, settingsModel } from './ollama.js';
import { deliver } from './comm.js';

/*
 * Postfach-Watch: prüft alle fünf Minuten die neuen Nachrichten, lässt sie vom Postfach-Agenten (tools/,
 * `POST /mail/triage`) einordnen und meldet die als „hoch“ eingestuften über die Kommunikation (Browser, Smartphone und Telegram). Hinaus gehen nur
 * Absender, Betreff und der kurze Grund; der Mailtext nicht. Der Stand (letzte gesehene UID) liegt in
 * settings (id `mailState`). Beim ersten Lauf wird nichts gemeldet, nur der Stand gesetzt.
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';
const INTERVAL_MS = 5 * 60 * 1000;
const BATCH = 10;

interface TriagedMail {
  uid: number;
  from: string;
  subject: string;
  priority: 'hoch' | 'mittel' | 'niedrig' | 'unbekannt';
  reason: string;
}

interface WatchState {
  lastUid?: number;
}

function readState(): WatchState {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'mailState'").get() as { data: string } | undefined;
  if (!row) return {};
  try {
    return JSON.parse(row.data) as WatchState;
  } catch {
    return {};
  }
}

function writeState(state: WatchState): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('mailState', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data: JSON.stringify(state), at: new Date().toISOString() });
}

async function triage(body: unknown): Promise<{ messages: TriagedMail[]; maxUid: number | null }> {
  const res = await fetch(`${TOOLS_URL}/mail/triage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });
  const data = (await res.json().catch(() => ({}))) as { detail?: unknown; messages?: TriagedMail[]; maxUid?: number | null };
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `Fehler ${res.status}`);
  return { messages: data.messages ?? [], maxUid: data.maxUid ?? null };
}

let running = false;

/** Ein Prüflauf. Ohne Postfach oder Modell passiert nichts. */
export async function checkMailOnce(): Promise<void> {
  if (running) return;
  const cfg = mailConfig();
  const model = settingsModel();
  if (!cfg || !model) return;
  running = true;
  try {
    const state = readState();
    const first = state.lastUid === undefined;
    const r = await triage({
      cfg,
      ollama_url: ollamaUrl(),
      model,
      folder: 'INBOX',
      limit: first ? 1 : BATCH,
      since_uid: first ? null : state.lastUid,
    });
    if (!first) {
      for (const m of r.messages) {
        if (m.priority !== 'hoch') continue;
        await deliver({
          title: 'Wichtige Mail',
          text: `Von: ${m.from}\nBetreff: ${m.subject || '(ohne Betreff)'}\n${m.reason}`,
          channels: ['telegram', 'web', 'app'],
          kind: 'mail',
        }).catch((err) => console.warn(`Mail-Meldung fehlgeschlagen: ${(err as Error).message}`));
      }
    }
    const newest = Math.max(r.maxUid ?? 0, state.lastUid ?? 0);
    writeState({ lastUid: newest });
  } catch (err) {
    console.warn(`Postfach-Prüfung fehlgeschlagen: ${(err as Error).message}`);
  } finally {
    running = false;
  }
}

export function startMailWatch(): void {
  setTimeout(() => {
    void checkMailOnce();
    setInterval(() => void checkMailOnce(), INTERVAL_MS);
  }, 60_000);
}
