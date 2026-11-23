import { Router } from 'express';
import { runCommAgent } from '../agents/comm.js';
import {
  CHANNELS,
  TEXT_MAX,
  TITLE_MAX,
  channelStatus,
  cleanChannels,
  cleanPriority,
  deliver,
  listNotifications,
  markAllRead,
  markRead,
  type Channel,
} from '../comm.js';

/** Kommunikation: Kanalstand, direkter Versand, Meldungsliste für Web und App und der Comm-Agent. */
export const commRouter = Router();

/** Stand der Kanäle `{telegram: {connected, bot}, web: {sessions}, app: {connected, lastSeen}}`. */
commRouter.get('/comm/channels', (_req, res) => res.json(channelStatus()));

/**
 * Meldung direkt zustellen, ohne Modell: `{title, text, priority?, channels?}` → die gespeicherte Meldung samt
 * Telegram-Ergebnis (`telegram`: sent, failed, skipped) und `fallback`. 400 bei ungültiger Eingabe.
 */
commRouter.post('/comm/send', async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!title || title.length > TITLE_MAX) return res.status(400).json({ error: `Titel fehlt oder ist länger als ${TITLE_MAX} Zeichen` });
  if (!text || text.length > TEXT_MAX) return res.status(400).json({ error: `Text fehlt oder ist länger als ${TEXT_MAX} Zeichen` });
  const raw = req.body?.channels;
  const channels = cleanChannels(raw);
  if (raw !== undefined && !channels) return res.status(400).json({ error: `channels: Liste aus ${CHANNELS.join(', ')}` });
  try {
    res.status(201).json(await deliver({ title, text, priority: cleanPriority(req.body?.priority), channels: channels ?? undefined, kind: 'manual' }));
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

/** Meldungen, neueste zuerst: `?channel=web|app`, `?unread=1`, `?limit=` (Standard 30, höchstens 100) → `{items, unread}`. */
commRouter.get('/notifications', (req, res) => {
  const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
  if (channel !== undefined && !CHANNELS.includes(channel as Channel)) return res.status(400).json({ error: 'channel ungültig' });
  res.json(
    listNotifications({
      channel: channel as Channel | undefined,
      unread: req.query.unread === '1' || req.query.unread === 'true',
      limit: Number(req.query.limit) || undefined,
    }),
  );
});

commRouter.post('/notifications/read-all', (_req, res) => res.json({ updated: markAllRead() }));

commRouter.post('/notifications/:id/read', (req, res) => {
  markRead(req.params.id);
  res.status(204).end();
});

/** Comm-Agent: `{request}` → `{answer, model, delivered}`; `delivered` sind die zugestellten Meldungen. 502 bei Fehler. */
commRouter.post('/agents/comm', async (req, res) => {
  const request = typeof req.body?.request === 'string' ? req.body.request.trim() : '';
  if (request.length < 2) return res.status(400).json({ error: 'Auftrag fehlt' });
  try {
    res.json(await runCommAgent(request.slice(0, 2000)));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
