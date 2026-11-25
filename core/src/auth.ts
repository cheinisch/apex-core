import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';

/*
 * Anmeldung für Dashboard und Android-App. Ein Konto (Benutzername + Passwort) für die ganze Instanz.
 * Passwort: scrypt mit Salz, nur der Hash liegt in der Datenbank (Zeile `auth` in `settings`).
 * Sitzungen: zufälliger Token, nur sein SHA-256 liegt in der Datenbank (Zeile `authSessions`).
 * Dashboard bekommt den Token als HttpOnly-Cookie, die App sendet ihn als `Authorization: Bearer`.
 * Solange kein Konto angelegt ist, sind alle Routen außer `/auth/*` und `/healthz` gesperrt.
 */

const COOKIE = 'apex_session';
const SESSION_DAYS = 30;
const TOUCH_EVERY_MS = 5 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;

interface Account { username: string; email?: string; displayName?: string; salt: string; hash: string; createdAt: string }
interface Session { id: string; hash: string; client: 'web' | 'app'; userAgent?: string; createdAt: string; expiresAt: string; lastUsed: string }

function readRow<T>(id: string, fallback: T): T {
  const row = db.prepare('SELECT data FROM settings WHERE id = ?').get(id) as { data: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.data) as T;
  } catch {
    return fallback;
  }
}

function writeRow(id: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES (@id, @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ id, data: JSON.stringify(value), at: new Date().toISOString() });
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (password: string, salt: string) => crypto.scryptSync(password, salt, 64).toString('hex');

export function accountExists(): boolean {
  return readRow<Account | null>('auth', null) !== null;
}

export function accountName(): string | null {
  return readRow<Account | null>('auth', null)?.username ?? null;
}

export function createAccount(username: string, password: string): void {
  if (accountExists()) throw new Error('Es gibt schon ein Konto.');
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) throw new Error('Benutzername: 3 bis 64 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich.');
  if (password.length < 8 || password.length > 200) throw new Error('Passwort: 8 bis 200 Zeichen.');
  const salt = crypto.randomBytes(16).toString('hex');
  writeRow('auth', { username, salt, hash: scrypt(password, salt), createdAt: new Date().toISOString() } satisfies Account);
}

export function verifyPassword(username: string, password: string): boolean {
  const acc = readRow<Account | null>('auth', null);
  if (!acc) return false;
  const given = Buffer.from(scrypt(password, acc.salt), 'hex');
  const expected = Buffer.from(acc.hash, 'hex');
  const nameOk = username.length === acc.username.length && crypto.timingSafeEqual(Buffer.from(username), Buffer.from(acc.username));
  return nameOk && crypto.timingSafeEqual(given, expected);
}

function sessions(): Session[] {
  const now = Date.now();
  return readRow<Session[]>('authSessions', []).filter((s) => Date.parse(s.expiresAt) > now);
}

/** Neue Sitzung anlegen; liefert den Klartext-Token (nur diesmal sichtbar). */
export function createSession(client: 'web' | 'app', userAgent?: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString();
  const list = sessions();
  list.push({
    id: crypto.randomUUID(),
    hash: sha256(token),
    client,
    userAgent: userAgent?.slice(0, 200),
    createdAt: now.toISOString(),
    expiresAt,
    lastUsed: now.toISOString(),
  });
  writeRow('authSessions', list);
  return { token, expiresAt };
}

export interface SessionInfo { id: string; client: 'web' | 'app'; userAgent: string | null; createdAt: string; lastUsed: string; expiresAt: string; current: boolean }

/** Alle angemeldeten Geräte; `current` markiert die Sitzung dieser Anfrage. Ohne Hashes. */
export function listSessions(currentToken: string | null): SessionInfo[] {
  const currentHash = currentToken ? sha256(currentToken) : null;
  return sessions()
    .map((s) => ({
      id: s.id,
      client: s.client,
      userAgent: s.userAgent ?? null,
      createdAt: s.createdAt,
      lastUsed: s.lastUsed,
      expiresAt: s.expiresAt,
      current: s.hash === currentHash,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.lastUsed.localeCompare(a.lastUsed));
}

/** Sitzung per ID beenden. Liefert false, wenn es sie nicht (mehr) gibt. */
export function revokeSessionById(id: string): boolean {
  const list = sessions();
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return false;
  writeRow('authSessions', next);
  return true;
}

export function accountInfo(): { username: string; email: string | null; displayName: string | null } | null {
  const acc = readRow<Account | null>('auth', null);
  return acc ? { username: acc.username, email: acc.email ?? null, displayName: acc.displayName ?? null } : null;
}

/**
 * Anzeigename des Kontos (z. B. „Christian Heinisch“). Er wird in der App und in Begrüßungen gezeigt,
 * der Anmeldename nicht. Leer = entfernen.
 */
export function setDisplayName(name: string): void {
  const acc = readRow<Account | null>('auth', null);
  if (!acc) throw new Error('Kein Konto vorhanden');
  const clean = name.trim().split(/\s+/).filter(Boolean).join(' ');
  if (clean.length > 64) throw new Error('Anzeigename ist zu lang (höchstens 64 Zeichen).');
  const next: Account = { ...acc };
  if (clean) next.displayName = clean;
  else delete next.displayName;
  writeRow('auth', next);
}

/**
 * Konto ändern. Jede Änderung braucht das aktuelle Passwort. Ändert sich das Passwort,
 * werden alle anderen Geräte abgemeldet (die aktuelle Sitzung bleibt).
 */
export function updateAccount(
  input: { username?: string; email?: string; currentPassword: string; newPassword?: string },
  currentToken: string | null,
): void {
  const acc = readRow<Account | null>('auth', null);
  if (!acc) throw new Error('Kein Konto vorhanden.');
  if (!verifyPassword(acc.username, input.currentPassword)) throw new Error('Das aktuelle Passwort stimmt nicht.');

  const next: Account = { ...acc };
  if (input.username !== undefined && input.username !== acc.username) {
    if (!/^[A-Za-z0-9._-]{3,64}$/.test(input.username)) throw new Error('Benutzername: 3 bis 64 Zeichen, nur Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich.');
    next.username = input.username;
  }
  if (input.email !== undefined) {
    const email = input.email.trim();
    if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('E-Mail-Adresse ist ungültig.');
    next.email = email || undefined;
  }
  let passwordChanged = false;
  if (input.newPassword) {
    if (input.newPassword.length < 8 || input.newPassword.length > 200) throw new Error('Passwort: 8 bis 200 Zeichen.');
    next.salt = crypto.randomBytes(16).toString('hex');
    next.hash = scrypt(input.newPassword, next.salt);
    passwordChanged = true;
  }
  writeRow('auth', next);

  if (passwordChanged) {
    const currentHash = currentToken ? sha256(currentToken) : null;
    writeRow('authSessions', sessions().filter((s) => s.hash === currentHash));
  }
}

/** Prüft einen Token und verlängert seine Laufzeit (höchstens alle 5 Minuten geschrieben). */
export function checkSession(token: string): boolean {
  const hash = sha256(token);
  const list = sessions();
  const s = list.find((x) => x.hash === hash);
  if (!s) return false;
  const now = Date.now();
  if (now - Date.parse(s.lastUsed) > TOUCH_EVERY_MS) {
    s.lastUsed = new Date(now).toISOString();
    s.expiresAt = new Date(now + SESSION_DAYS * 86400_000).toISOString();
    writeRow('authSessions', list);
  }
  return true;
}

export function revokeSession(token: string): void {
  const hash = sha256(token);
  writeRow('authSessions', sessions().filter((s) => s.hash !== hash));
}

// Fehlversuche für das eine Konto: nach 10 Fehlern in 15 Minuten gesperrt (unabhängig von der Adresse,
// damit sich die Sperre nicht über gefälschte Herkunftsangaben umgehen lässt).
let fails: { count: number; since: number } | null = null;

export function loginBlocked(): boolean {
  if (!fails) return false;
  if (Date.now() - fails.since > LOGIN_WINDOW_MS) {
    fails = null;
    return false;
  }
  return fails.count >= LOGIN_MAX_FAILS;
}

export function recordFailure(): void {
  if (!fails || Date.now() - fails.since > LOGIN_WINDOW_MS) fails = { count: 1, since: Date.now() };
  else fails.count += 1;
}

export function clearFailures(): void {
  fails = null;
}

/**
 * Konto aus APEX_ADMIN_USER / APEX_ADMIN_PASSWORD anlegen, falls noch keins existiert.
 * Wirkt nur beim ersten Start; spätere Änderungen an den Variablen ändern das Konto nicht.
 */
export function bootstrapAccountFromEnv(): void {
  const user = process.env.APEX_ADMIN_USER?.trim();
  const password = process.env.APEX_ADMIN_PASSWORD;
  if (!user || !password || accountExists()) return;
  try {
    createAccount(user, password);
    console.log(`Konto „${user}“ aus APEX_ADMIN_USER angelegt.`);
  } catch (err) {
    console.warn(`Konto aus der Umgebung nicht angelegt: ${(err as Error).message}`);
  }
}

export function tokenFrom(req: Request): string | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7).trim() || null;
  const cookie = req.headers.cookie ?? '';
  for (const part of cookie.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('=')) || null;
  }
  return null;
}

export function isSecure(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export function setCookie(req: Request, res: Response, token: string): void {
  const parts = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${SESSION_DAYS * 86400}`];
  if (isSecure(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearCookie(req: Request, res: Response): void {
  const parts = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (isSecure(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function isAuthenticated(req: Request): boolean {
  const t = tokenFrom(req);
  return t !== null && checkSession(t);
}

// Diese Pfade brauchen keine Anmeldung. Alles andere unter /auth/* (Konto, Geräte) ist geschützt.
const PUBLIC_PATHS = new Set(['/healthz', '/auth/status', '/auth/setup', '/auth/login', '/auth/logout']);

/** Sperrt alles außer den öffentlichen Pfaden, solange nicht angemeldet. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (PUBLIC_PATHS.has(req.path)) return next();
  const token = tokenFrom(req);
  if (token && checkSession(token)) {
    // Die Sitzung wurde gerade verlängert. Das Browser-Cookie läuft sonst mit dem Login ab, also mitziehen.
    // Die App (Bearer-Token) braucht kein Cookie.
    if (!req.headers.authorization?.startsWith('Bearer ')) setCookie(req, res, token);
    return next();
  }
  const setup = !accountExists();
  res.status(401).json({ error: setup ? 'Einrichtung erforderlich' : 'Anmeldung erforderlich', setup });
}
