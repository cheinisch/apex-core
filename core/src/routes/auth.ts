import { Router } from 'express';
import {
  accountExists, accountInfo, accountName, setDisplayName, clearCookie, clearFailures, createAccount, createSession, isAuthenticated,
  listSessions, loginBlocked, recordFailure, revokeSession, revokeSessionById, setCookie, tokenFrom, updateAccount,
  verifyPassword,
} from '../auth.js';

export const authRouter = Router();

const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : null);

authRouter.get('/auth/status', (req, res) => {
  res.json({ configured: accountExists(), authenticated: isAuthenticated(req), username: accountName() });
});

// Ersteinrichtung: nur, solange noch kein Konto existiert.
authRouter.post('/auth/setup', (req, res) => {
  const username = str(req.body?.username, 64);
  const password = str(req.body?.password, 200);
  if (!username || !password) return res.status(400).json({ error: 'Benutzername und Passwort sind erforderlich' });
  if (accountExists()) return res.status(409).json({ error: 'Es gibt schon ein Konto' });
  try {
    createAccount(username, password);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
  const client = req.body?.client === 'app' ? 'app' : 'web';
  const { token, expiresAt } = createSession(client, req.headers['user-agent']);
  if (client === 'web') setCookie(req, res, token);
  res.status(201).json({ username, expiresAt, ...(client === 'app' ? { token } : {}) });
});

authRouter.post('/auth/login', (req, res) => {
  if (loginBlocked()) return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' });
  const username = str(req.body?.username, 64);
  const password = str(req.body?.password, 200);
  if (!username || !password || !verifyPassword(username, password)) {
    recordFailure();
    return res.status(401).json({ error: 'Benutzername oder Passwort falsch' });
  }
  clearFailures();
  const client = req.body?.client === 'app' ? 'app' : 'web';
  const { token, expiresAt } = createSession(client, req.headers['user-agent']);
  if (client === 'web') setCookie(req, res, token);
  res.json({ username, expiresAt, ...(client === 'app' ? { token } : {}) });
});

authRouter.post('/auth/logout', (req, res) => {
  const t = tokenFrom(req);
  if (t) revokeSession(t);
  clearCookie(req, res);
  res.status(204).end();
});

// Konto und angemeldete Geräte (geschützt): nur mit gültiger Sitzung.
authRouter.get('/auth/account', (req, res) => {
  const info = accountInfo();
  if (!info) return res.status(404).json({ error: 'Kein Konto vorhanden' });
  res.json({ ...info, sessions: listSessions(tokenFrom(req)) });
});

// Anzeigename des Kontos setzen (geschützt). Ohne Passwort, weil nur der Anzeigename geändert wird.
authRouter.post('/auth/display-name', (req, res) => {
  const raw = req.body?.displayName;
  if (typeof raw !== 'string' || raw.length > 200) {
    return res.status(400).json({ error: 'displayName ist ungültig' });
  }
  try {
    setDisplayName(raw);
  } catch (err) {
    return res.status(400).json({ error: (err as Error).message });
  }
  res.json(accountInfo());
});

authRouter.patch('/auth/account', (req, res) => {
  const b = req.body ?? {};
  const currentPassword = str(b.currentPassword, 200);
  if (!currentPassword) return res.status(400).json({ error: 'Aktuelles Passwort ist erforderlich' });
  const username = b.username === undefined ? undefined : str(b.username, 64) ?? undefined;
  const email = b.email === undefined ? undefined : typeof b.email === 'string' ? b.email : undefined;
  const newPassword = b.newPassword === undefined || b.newPassword === '' ? undefined : str(b.newPassword, 200) ?? undefined;
  if (b.username !== undefined && username === undefined) return res.status(400).json({ error: 'Benutzername ist ungültig' });
  if (b.email !== undefined && email === undefined) return res.status(400).json({ error: 'E-Mail-Adresse ist ungültig' });
  if (b.newPassword !== undefined && b.newPassword !== '' && newPassword === undefined) return res.status(400).json({ error: 'Neues Passwort ist ungültig' });
  try {
    updateAccount({ username, email, currentPassword, newPassword }, tokenFrom(req));
  } catch (err) {
    const msg = (err as Error).message;
    return res.status(msg.includes('aktuelle Passwort') ? 401 : 400).json({ error: msg });
  }
  res.json(accountInfo());
});

// Passwort ändern. POST statt PATCH, weil die Android-App kein PATCH senden kann.
// Die aktuelle Sitzung bleibt, alle anderen Geräte werden abgemeldet.
authRouter.post('/auth/password', (req, res) => {
  if (loginBlocked()) return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte später erneut versuchen.' });
  const currentPassword = str(req.body?.currentPassword, 200);
  const newPassword = str(req.body?.newPassword, 200);
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Aktuelles und neues Passwort sind erforderlich' });
  }
  try {
    updateAccount({ currentPassword, newPassword }, tokenFrom(req));
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes('aktuelle Passwort')) {
      recordFailure();
      return res.status(401).json({ error: msg });
    }
    return res.status(400).json({ error: msg });
  }
  clearFailures();
  res.status(204).end();
});

authRouter.delete('/auth/sessions/:id', (req, res) => {
  const own = listSessions(tokenFrom(req)).find((s) => s.id === req.params.id);
  if (!revokeSessionById(req.params.id)) return res.status(404).json({ error: 'Gerät nicht gefunden' });
  if (own?.current) clearCookie(req, res);
  res.status(204).end();
});

// Wer ist angemeldet? Für die App beim Start, um einen gespeicherten Token zu prüfen.
authRouter.get('/auth/me', (_req, res) => {
  const info = accountInfo();
  if (!info) return res.status(404).json({ error: 'Kein Konto vorhanden' });
  res.json({ username: info.username, email: info.email });
});
