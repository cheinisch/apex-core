import { Router } from 'express';
import { dropPresence, reportPresence } from '../presence.js';

/** Anwesenheit des Dashboards (siehe `presence.ts`). */
export const presenceRouter = Router();

/**
 * `{clientId, conversationId?, gone?}` → `204`. `conversationId` = Gespräch, das im Browser gerade sichtbar ist
 * (leer, wenn keins); `gone: true` meldet den Browser ab. 400 bei fehlender oder ungültiger Kennung.
 */
presenceRouter.post('/presence', (req, res) => {
  const clientId = req.body?.clientId;
  if (typeof clientId !== 'string' || clientId.length < 8 || clientId.length > 80) return res.status(400).json({ error: 'clientId ungültig' });
  if (req.body?.gone === true) {
    dropPresence(clientId);
    return res.status(204).end();
  }
  const conv = req.body?.conversationId;
  reportPresence(clientId, typeof conv === 'string' && conv.length > 0 && conv.length <= 80 ? conv : null);
  res.status(204).end();
});
