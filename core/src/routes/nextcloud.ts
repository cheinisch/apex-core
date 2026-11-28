import { Router } from 'express';
import {
  checkNextcloudInput,
  clearNextcloud,
  listNextcloudCalendars,
  nextcloudConfig,
  saveNextcloud,
  setCalendarAccess,
  verifyNextcloud,
} from '../nextcloud.js';

/** Nextcloud-Anbindung: Status ohne Passwort, Verbinden (Zugangsdaten werden geprüft), Testen, Trennen. */
export const nextcloudRouter = Router();

function status() {
  const c = nextcloudConfig();
  return { configured: !!c, url: c?.url ?? '', username: c?.username ?? '' };
}

nextcloudRouter.get('/nextcloud', (_req, res) => res.json(status()));

/** `{url, username, password}` → Status; prüft die Zugangsdaten bei Nextcloud, 400 bei Eingabefehlern, 502 wenn Nextcloud scheitert. */
nextcloudRouter.post('/nextcloud', async (req, res) => {
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const problem = checkNextcloudInput(url, username, password);
  if (problem) return res.status(400).json({ error: problem });
  try {
    const calendars = await verifyNextcloud({ url, username, password });
    saveNextcloud({ url, username, password });
    res.json({ ...status(), calendars });
  } catch (e) {
    res.status(502).json({ error: `Nextcloud nicht erreichbar oder Zugangsdaten falsch (${(e as Error).message})` });
  }
});

/** Erneut prüfen, ob die gespeicherten Zugangsdaten noch funktionieren. */
nextcloudRouter.post('/nextcloud/test', async (_req, res) => {
  const cfg = nextcloudConfig();
  if (!cfg) return res.status(400).json({ error: 'Nextcloud ist nicht verbunden' });
  try {
    const calendars = await verifyNextcloud(cfg);
    res.json({ ok: true, calendars });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Alle Kalender und Aufgabenlisten mit Freigabe (`read`, `write`); 400 ohne Verbindung, 502 wenn Nextcloud scheitert. */
nextcloudRouter.get('/nextcloud/calendars', async (_req, res) => {
  const cfg = nextcloudConfig();
  if (!cfg) return res.status(400).json({ error: 'Nextcloud ist nicht verbunden' });
  try {
    res.json(await listNextcloudCalendars(cfg));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** `{kind, id, read, write}` → Freigabe; beides `false` nimmt die Freigabe zurück. 400 bei ungültiger Eingabe. */
nextcloudRouter.put('/nextcloud/access', (req, res) => {
  const { kind, id, read, write } = req.body ?? {};
  if (kind !== 'events' && kind !== 'tasks') return res.status(400).json({ error: 'kind muss events oder tasks sein' });
  if (typeof id !== 'string' || !id || id.length > 500) return res.status(400).json({ error: 'id fehlt' });
  if (typeof read !== 'boolean' || typeof write !== 'boolean') return res.status(400).json({ error: 'read und write müssen true oder false sein' });
  if (!nextcloudConfig()) return res.status(400).json({ error: 'Nextcloud ist nicht verbunden' });
  try {
    setCalendarAccess(kind, id, { read, write });
    res.json({ kind, id, read, write });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

nextcloudRouter.delete('/nextcloud', (_req, res) => {
  clearNextcloud();
  res.status(204).end();
});
