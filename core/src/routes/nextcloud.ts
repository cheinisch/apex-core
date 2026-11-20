import { Router } from 'express';
import {
  checkNextcloudInput,
  clearNextcloud,
  davServerUrl,
  nextcloudConfig,
  saveNextcloud,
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
    saveNextcloud({ url: davServerUrl(url), username, password });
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

nextcloudRouter.delete('/nextcloud', (_req, res) => {
  clearNextcloud();
  res.status(204).end();
});
