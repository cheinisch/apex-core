import { Router } from 'express';
import {
  checkMailInput,
  clearMail,
  listMail,
  mailConfig,
  mailKeyMissing,
  readMail,
  saveMail,
  verifyMail,
  type MailConfig,
} from '../mail.js';

/** Postfach-Anbindung (nur lesend): Status ohne Passwort, Verbinden (Zugangsdaten werden geprüft), Trennen, Nachrichten lesen. */
export const mailRouter = Router();

const DEFAULT_FOLDER = 'INBOX';

function status() {
  const c = mailConfig();
  return {
    configured: !!c,
    keyMissing: mailKeyMissing(),
    host: c?.host ?? '',
    port: c?.port ?? 993,
    ssl: c?.ssl ?? true,
    username: c?.username ?? '',
  };
}

const folderOf = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : DEFAULT_FOLDER);

mailRouter.get('/mail', (_req, res) => res.json(status()));

/** `{host, port, ssl, username, password}` → Status plus Ordnerliste; prüft die Zugangsdaten, speichert nur bei Erfolg. */
mailRouter.post('/mail', async (req, res) => {
  const b = req.body ?? {};
  const cfg: MailConfig = {
    host: typeof b.host === 'string' ? b.host.trim() : '',
    port: Number(b.port ?? 993),
    ssl: b.ssl !== false,
    username: typeof b.username === 'string' ? b.username.trim() : '',
    password: typeof b.password === 'string' ? b.password : '',
  };
  const problem = checkMailInput(cfg);
  if (problem) return res.status(400).json({ error: problem });
  if (mailKeyMissing()) {
    return res.status(503).json({ error: 'APEX_SECRET_KEY ist im Core nicht gesetzt; ohne Schlüssel werden keine Zugangsdaten gespeichert' });
  }
  try {
    const r = await verifyMail(cfg);
    saveMail(cfg);
    res.json({ ...status(), folders: r.folders });
  } catch (e) {
    res.status(502).json({ error: `Postfach nicht erreichbar oder Zugangsdaten falsch (${(e as Error).message})` });
  }
});

mailRouter.post('/mail/test', async (_req, res) => {
  const cfg = mailConfig();
  if (!cfg) return res.status(400).json({ error: 'Postfach ist nicht verbunden' });
  try {
    const r = await verifyMail(cfg);
    res.json({ ok: true, folders: r.folders });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

mailRouter.delete('/mail', (_req, res) => {
  clearMail();
  res.status(204).end();
});

/** Neueste Nachrichten des Ordners (Standard INBOX), neueste zuerst. */
mailRouter.get('/mail/messages', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  try {
    res.json(await listMail(folderOf(req.query.folder), limit));
  } catch (e) {
    const msg = (e as Error).message;
    res.status(msg === 'Postfach ist nicht verbunden' ? 400 : 502).json({ error: msg });
  }
});

/** Eine Nachricht als Klartext; die Nachricht bleibt ungelesen. */
mailRouter.get('/mail/messages/:uid', async (req, res) => {
  if (!/^\d{1,10}$/.test(req.params.uid) || Number(req.params.uid) < 1) {
    return res.status(400).json({ error: 'ungültige Nachrichten-Nummer' });
  }
  try {
    res.json(await readMail(folderOf(req.query.folder), Number(req.params.uid)));
  } catch (e) {
    const msg = (e as Error).message;
    res.status(msg === 'Postfach ist nicht verbunden' ? 400 : 502).json({ error: msg });
  }
});
