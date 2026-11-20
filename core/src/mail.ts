import crypto from 'node:crypto';
import { db } from './db.js';

/*
 * Postfach (IMAP) im Core: Zugangsdaten liegen verschlüsselt (AES-256-GCM) in der Zeile `mail` der Tabelle
 * `settings`; `GET /settings` liefert sie nicht aus. Der Schlüssel kommt aus `APEX_SECRET_KEY` und liegt nicht in
 * der Datenbank. Ohne Schlüssel wird nichts gespeichert.
 * Lesen übernimmt der Python-Dienst `tools/` (app/mail_client.py); der Core reicht Zugangsdaten nur pro Anfrage durch.
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

export interface MailConfig {
  host: string;
  port: number;
  ssl: boolean;
  username: string;
  password: string;
}

function key(): Buffer | null {
  const secret = process.env.APEX_SECRET_KEY;
  return secret ? crypto.createHash('sha256').update(secret).digest() : null;
}

export function mailKeyMissing(): boolean {
  return !key();
}

function encrypt(plain: string, k: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}

function decrypt(raw: string, k: Buffer): string {
  const o = JSON.parse(raw) as { iv: string; tag: string; data: string };
  const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(o.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(o.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(o.data, 'base64')), decipher.final()]).toString('utf8');
}

export function mailConfig(): MailConfig | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'mail'").get() as { data: string } | undefined;
  const k = key();
  if (!row || !k) return null;
  try {
    const c = JSON.parse(decrypt(row.data, k)) as Partial<MailConfig>;
    return c.host && c.username && c.password
      ? { host: c.host, port: c.port ?? 993, ssl: c.ssl !== false, username: c.username, password: c.password }
      : null;
  } catch {
    return null;
  }
}

export function saveMail(cfg: MailConfig): void {
  const k = key();
  if (!k) throw new Error('APEX_SECRET_KEY ist nicht gesetzt');
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('mail', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data: encrypt(JSON.stringify(cfg), k), at: new Date().toISOString() });
}

export function clearMail(): void {
  db.prepare("DELETE FROM settings WHERE id = 'mail'").run();
}

export function checkMailInput(cfg: MailConfig): string | null {
  if (!cfg.host || /\s/.test(cfg.host)) return 'Server fehlt oder enthält Leerzeichen';
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) return 'Port muss zwischen 1 und 65535 liegen';
  if (!cfg.username.trim()) return 'Benutzername fehlt';
  if (!cfg.password.trim()) return 'Passwort fehlt';
  return null;
}

function requireConfig(): MailConfig {
  const cfg = mailConfig();
  if (!cfg) throw new Error('Postfach ist nicht verbunden');
  return cfg;
}

/** Aufruf des Python-Dienstes; Fehlermeldungen des Dienstes werden durchgereicht. */
async function callTools<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${TOOLS_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const data = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (!res.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : `Fehler ${res.status}`;
    throw new Error(detail);
  }
  return data as T;
}

export async function verifyMail(cfg: MailConfig): Promise<{ folders: string[] }> {
  return callTools('/mail/verify', cfg);
}

export async function listMail(folder: string, limit: number): Promise<{ uid: number; from: string; subject: string; date: string; unseen: boolean }[]> {
  const r = await callTools<{ messages: { uid: number; from: string; subject: string; date: string; unseen: boolean }[] }>(
    '/mail/messages',
    { cfg: requireConfig(), folder, limit },
  );
  return r.messages;
}

export async function readMail(folder: string, uid: number): Promise<{ uid: number; folder: string; from: string; subject: string; date: string; body: string; truncated: boolean }> {
  return callTools('/mail/message', { cfg: requireConfig(), folder, uid });
}

/** Nachrichten eines Zeitraums (`since` einschließlich, `before` ausschließlich; YYYY-MM-DD). Neueste zuerst. */
export async function mailPeriod(folder: string, since: string | null, before: string | null, limit: number): Promise<{ uid: number; from: string; subject: string; date: string; unseen: boolean }[]> {
  const r = await callTools<{ messages: { uid: number; from: string; subject: string; date: string; unseen: boolean }[] }>(
    '/mail/period',
    { cfg: requireConfig(), folder, since, before, limit },
  );
  return r.messages;
}
