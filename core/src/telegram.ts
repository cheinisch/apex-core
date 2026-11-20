import { db } from './db.js';

/**
 * Telegram-Bot als Ausgangskanal: Apex schickt Nachrichten an einen Chat (z. B. Warnungen, Ergebnisse).
 * Token und Chat-ID liegen in einer eigenen Zeile (id='telegram') der Tabelle `settings`. Diese Zeile
 * liefert `GET /settings` nicht aus, der Token geht also nie an den Browser.
 */

export interface TelegramConfig {
  token: string;
  chatId: string;
  botName: string | null;
}

const API = 'https://api.telegram.org';
const TOKEN = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
const CHAT = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,})$/;

/** Fehlermeldung für ungültige Eingaben, sonst `null`. */
export function checkTelegramInput(token: string, chatId: string): string | null {
  if (!TOKEN.test(token)) return 'Bot-Token sieht nicht richtig aus (Form 123456:ABC…)';
  if (!CHAT.test(chatId)) return 'Chat-ID fehlt oder ist ungültig (Zahl oder @kanal)';
  return null;
}

export function telegramConfig(): TelegramConfig | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'telegram'").get() as { data: string } | undefined;
  if (!row) return null;
  try {
    const c = JSON.parse(row.data) as Partial<TelegramConfig>;
    return c.token && c.chatId ? { token: c.token, chatId: c.chatId, botName: c.botName ?? null } : null;
  } catch {
    return null;
  }
}

export function saveTelegram(cfg: TelegramConfig): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('telegram', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data: JSON.stringify(cfg), at: new Date().toISOString() });
}

export function clearTelegram(): void {
  db.prepare("DELETE FROM settings WHERE id = 'telegram'").run();
}

/** Ruft eine Bot-Methode auf. `timeoutMs` größer wählen, wenn Telegram auf Antwort warten lässt (getUpdates). */
export async function call<T>(token: string, method: string, body?: unknown, timeoutMs = 15000): Promise<T> {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || !j.ok) throw new Error(j.description ?? `Telegram antwortet mit ${res.status}`);
  return j.result as T;
}

/** Prüft den Token über `getMe` und gibt den Benutzernamen des Bots zurück. */
export async function verifyBot(token: string): Promise<string> {
  const me = await call<{ username?: string; first_name?: string }>(token, 'getMe');
  return me.username ?? me.first_name ?? 'Bot';
}

/**
 * Schickt eine Nachricht an den gespeicherten Chat. `extra` sind weitere sendMessage-Felder (z. B. reply_markup).
 * Wirft, wenn nichts verbunden ist oder Telegram scheitert.
 */
export async function sendTelegram(text: string, extra: Record<string, unknown> = {}): Promise<void> {
  const cfg = telegramConfig();
  if (!cfg) throw new Error('Telegram ist nicht verbunden');
  await call(cfg.token, 'sendMessage', { chat_id: cfg.chatId, text: text.slice(0, 4000), ...extra });
}
