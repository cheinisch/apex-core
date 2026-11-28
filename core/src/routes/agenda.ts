import { Router } from 'express';
import { listNextcloudEvents, nextcloudConfig } from '../nextcloud.js';
import { appTimezone } from '../timezone.js';

/** Agenda der Übersicht: heutige Termine aus den freigegebenen Nextcloud-Kalendern (nur lesen). */
export const agendaRouter = Router();

/** Kalendertag in der Zeitzone `tz` als YYYY-MM-DD, `offset` Tage ab heute. */
function dayIso(tz: string, offset: number): string {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** `{configured, events}`; ohne Nextcloud-Verbindung leer, 502 wenn Nextcloud scheitert oder kein Kalender zum Lesen freigegeben ist. */
agendaRouter.get('/agenda', async (_req, res) => {
  const cfg = nextcloudConfig();
  if (!cfg) return res.json({ configured: false, events: [] });
  const tz = appTimezone();
  try {
    const events = await listNextcloudEvents(cfg, `${dayIso(tz, 0)}T00:00:00`, `${dayIso(tz, 1)}T00:00:00`, tz);
    res.json({ configured: true, events });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
