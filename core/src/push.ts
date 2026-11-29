import crypto from 'node:crypto';
import { listSessions } from './auth.js';
import { db } from './db.js';
import { decryptSecret, encryptSecret, secretKeyMissing } from './secretBox.js';

/*
 * Push für die Android-App über Firebase Cloud Messaging (HTTP v1), ohne Firebase-SDK:
 * Der Schlüssel (Service-Account-JSON aus der Firebase-Konsole) wird im Dashboard eingegeben und liegt wie die
 * Postfach-Zugangsdaten verschlüsselt (AES-256-GCM, `APEX_SECRET_KEY`) in der Zeile `push` der Tabelle `settings`.
 * `GET /settings` liefert sie nicht aus. Aus dem Schlüssel signiert der Core ein JWT (RS256), tauscht es bei Google
 * gegen ein kurzlebiges Zugriffstoken und ruft damit `messages:send` je Gerät auf.
 * Geräte-Tokens meldet die App selbst an (`POST /push/devices`) und werden mit der Sitzung verknüpft: endet die
 * Sitzung, verschwindet das Token vor dem nächsten Versand.
 */

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TIMEOUT_MS = 15000;
/** Name des Benachrichtigungskanals in der App (siehe `Push.kt`); beides muss übereinstimmen. */
export const ANDROID_CHANNEL_ID = 'apex_default';

interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface PushStatus {
  configured: boolean;
  /** Ohne `APEX_SECRET_KEY` lässt sich nichts speichern. */
  keyMissing: boolean;
  projectId: string | null;
  clientEmail: string | null;
  /** Anzahl angemeldeter Geräte mit Push-Token. */
  devices: number;
}

export interface PushResult {
  sent: number;
  failed: number;
  /** Warum nichts versendet wurde (nicht verbunden, kein Gerät), sonst `null`. */
  skipped: string | null;
  error: string | null;
}

function readAccount(): ServiceAccount | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'push'").get() as { data: string } | undefined;
  if (!row || secretKeyMissing()) return null;
  try {
    const a = JSON.parse(decryptSecret(row.data)) as Partial<ServiceAccount>;
    return a.projectId && a.clientEmail && a.privateKey ? { projectId: a.projectId, clientEmail: a.clientEmail, privateKey: a.privateKey } : null;
  } catch {
    return null;
  }
}

/** Entfernt Geräte, deren Sitzung beendet oder abgelaufen ist. */
function pruneTokens(): void {
  const active = new Set(listSessions(null).map((s) => s.id));
  const rows = db.prepare('SELECT token, session_id FROM push_tokens').all() as { token: string; session_id: string | null }[];
  const del = db.prepare('DELETE FROM push_tokens WHERE token = ?');
  for (const r of rows) if (r.session_id && !active.has(r.session_id)) del.run(r.token);
}

function deviceTokens(): string[] {
  pruneTokens();
  return (db.prepare('SELECT token FROM push_tokens ORDER BY updated_at DESC').all() as { token: string }[]).map((r) => r.token);
}

export function pushStatus(): PushStatus {
  const a = readAccount();
  pruneTokens();
  const devices = (db.prepare('SELECT COUNT(*) AS n FROM push_tokens').get() as { n: number }).n;
  return { configured: !!a, keyMissing: secretKeyMissing(), projectId: a?.projectId ?? null, clientEmail: a?.clientEmail ?? null, devices };
}

/**
 * Liest die Service-Account-JSON (Text oder schon geparstes Objekt) und prüft die Pflichtfelder.
 * Liefert die Daten oder eine verständliche Fehlermeldung.
 */
export function parseServiceAccount(input: unknown): ServiceAccount | string {
  let o: unknown = input;
  if (typeof input === 'string') {
    try {
      o = JSON.parse(input);
    } catch {
      return 'Das ist keine gültige JSON-Datei. Bitte den vollständigen Inhalt der Schlüsseldatei einfügen.';
    }
  }
  if (!o || typeof o !== 'object') return 'Der Schlüssel fehlt.';
  const j = o as Record<string, unknown>;
  if (j.type !== 'service_account') return 'Das ist kein Service-Account-Schlüssel (Feld „type“ muss „service_account“ sein).';
  const projectId = typeof j.project_id === 'string' ? j.project_id.trim() : '';
  const clientEmail = typeof j.client_email === 'string' ? j.client_email.trim() : '';
  const privateKey = typeof j.private_key === 'string' ? j.private_key : '';
  if (!projectId || !clientEmail || !privateKey) return 'Im Schlüssel fehlen project_id, client_email oder private_key.';
  if (!privateKey.includes('BEGIN PRIVATE KEY')) return 'private_key ist kein gültiger privater Schlüssel.';
  try {
    crypto.createPrivateKey(privateKey);
  } catch {
    return 'private_key lässt sich nicht lesen.';
  }
  return { projectId, clientEmail, privateKey };
}

const b64url = (v: Buffer | string) => Buffer.from(v).toString('base64url');

let cached: { email: string; token: string; expiresAt: number } | null = null;

/** Zugriffstoken für FCM; zwischengespeichert bis kurz vor Ablauf. Wirft mit der Meldung von Google. */
async function accessToken(a: ServiceAccount, force = false): Promise<string> {
  if (!force && cached && cached.email === a.clientEmail && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(
    JSON.stringify({ iss: a.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
  )}`;
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(a.privateKey);
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(signature)}` }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((e: Error) => {
    throw new Error(`Google nicht erreichbar (${e.message}). Der Core braucht Internetzugang zu oauth2.googleapis.com.`);
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(`Google lehnt den Schlüssel ab: ${data.error_description ?? data.error ?? `HTTP ${res.status}`}`);
  }
  cached = { email: a.clientEmail, token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

/** Speichert den Schlüssel erst, wenn Google ihn akzeptiert (Token-Tausch klappt). */
export async function savePush(a: ServiceAccount): Promise<void> {
  const data = encryptSecret(JSON.stringify(a)); // wirft ohne APEX_SECRET_KEY
  await accessToken(a, true);
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('push', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data, at: new Date().toISOString() });
}

export function clearPush(): void {
  db.prepare("DELETE FROM settings WHERE id = 'push'").run();
  cached = null;
}

export function registerDevice(token: string, sessionId: string | null): void {
  const at = new Date().toISOString();
  db.prepare(
    `INSERT INTO push_tokens (token, session_id, created_at, updated_at) VALUES (@token, @sessionId, @at, @at)
     ON CONFLICT(token) DO UPDATE SET session_id = @sessionId, updated_at = @at`,
  ).run({ token, sessionId, at });
}

export function unregisterDevice(token: string): void {
  db.prepare('DELETE FROM push_tokens WHERE token = ?').run(token);
}

export interface PushMessage {
  title: string;
  body: string;
  /** `high` weckt das Gerät, `normal` nicht unbedingt. */
  priority?: 'high' | 'normal';
  /** Zusatzdaten für die App (Werte müssen Text sein). */
  data?: Record<string, string>;
}

/** Ergebnis einer einzelnen Zustellung: Token ungültig (dann löschen), Zugriff abgelaufen oder sonstiger Fehler. */
async function sendOne(a: ServiceAccount, token: string, m: PushMessage, authToken: string): Promise<{ ok: boolean; invalid?: boolean; unauthorized?: boolean; error?: string }> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.projectId)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: m.title, body: m.body },
        data: m.data ?? {},
        android: {
          priority: m.priority === 'normal' ? 'NORMAL' : 'HIGH',
          notification: { channel_id: ANDROID_CHANNEL_ID },
        },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return { ok: true };
  const err = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string; details?: { errorCode?: string }[] } };
  const code = err.error?.details?.find((d) => d.errorCode)?.errorCode ?? err.error?.status;
  if (res.status === 401) return { ok: false, unauthorized: true, error: 'Zugriff abgelehnt' };
  // UNREGISTERED: App deinstalliert oder Token erneuert; INVALID_ARGUMENT bei kaputtem Token.
  if (code === 'UNREGISTERED' || res.status === 404 || (code === 'INVALID_ARGUMENT' && /registration token/i.test(err.error?.message ?? ''))) {
    return { ok: false, invalid: true, error: 'Token ungültig' };
  }
  return { ok: false, error: `${code ?? `HTTP ${res.status}`}${err.error?.message ? `: ${err.error.message}` : ''}`.slice(0, 300) };
}

/** Schickt eine Meldung an alle Geräte. Wirft nie; Fehler stehen im Ergebnis. */
export async function sendPush(m: PushMessage): Promise<PushResult> {
  const a = readAccount();
  if (!a) return { sent: 0, failed: 0, skipped: 'Push ist nicht eingerichtet', error: null };
  const tokens = deviceTokens();
  if (tokens.length === 0) return { sent: 0, failed: 0, skipped: 'Kein Gerät angemeldet', error: null };

  let sent = 0;
  let failed = 0;
  let error: string | null = null;
  try {
    let auth = await accessToken(a);
    for (const token of tokens) {
      let r = await sendOne(a, token, m, auth);
      if (r.unauthorized) {
        auth = await accessToken(a, true);
        r = await sendOne(a, token, m, auth);
      }
      if (r.ok) sent += 1;
      else {
        failed += 1;
        error = r.error ?? error;
        if (r.invalid) unregisterDevice(token);
      }
    }
  } catch (e) {
    failed = tokens.length - sent;
    error = (e as Error).message.slice(0, 300);
  }
  return { sent, failed, skipped: null, error };
}
