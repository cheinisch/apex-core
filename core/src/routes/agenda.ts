import { Router } from 'express';
import { listNextcloudEvents, listNextcloudTasks, nextcloudConfig } from '../nextcloud.js';
import { appTimezone } from '../timezone.js';

/** Agenda der Übersicht: heutige Termine und offene Aufgaben aus den freigegebenen Nextcloud-Kalendern und -Listen (nur lesen). */
export const agendaRouter = Router();

/** Kalendertag in der Zeitzone `tz` als YYYY-MM-DD, `offset` Tage ab heute. */
function dayIso(tz: string, offset: number): string {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * `{configured, events, tasks, eventsError?, tasksError?}`. Termine und Aufgaben werden getrennt gelesen: scheitert eines
 * (z. B. keine Freigabe zum Lesen), steht der Grund im jeweiligen `…Error`, das andere kommt trotzdem.
 * Ohne Nextcloud-Verbindung ist alles leer. Mit `?list=<Listen-Kennung>` kommen die Aufgaben nur aus dieser Liste.
 */
agendaRouter.get('/agenda', async (req, res) => {
  const cfg = nextcloudConfig();
  if (!cfg) return res.json({ configured: false, events: [], tasks: [] });
  const tz = appTimezone();
  const list = typeof req.query.list === 'string' && req.query.list.trim() ? req.query.list.trim() : undefined;
  const [events, tasks] = await Promise.allSettled([
    listNextcloudEvents(cfg, `${dayIso(tz, 0)}T00:00:00`, `${dayIso(tz, 1)}T00:00:00`, tz),
    listNextcloudTasks(cfg, tz, list),
  ]);
  const reason = (r: PromiseRejectedResult) => (r.reason instanceof Error ? r.reason.message : String(r.reason));
  res.json({
    configured: true,
    events: events.status === 'fulfilled' ? events.value : [],
    tasks: tasks.status === 'fulfilled' ? tasks.value : [],
    ...(events.status === 'rejected' ? { eventsError: reason(events) } : {}),
    ...(tasks.status === 'rejected' ? { tasksError: reason(tasks) } : {}),
  });
});
