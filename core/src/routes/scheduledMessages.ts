import { Router } from 'express';
import { db } from '../db.js';

/** Geplante Nachrichten und Aufträge aus dem Chat (siehe `scheduledMessages.ts`): ansehen und vorher löschen. */
export const scheduledMessagesRouter = Router();

scheduledMessagesRouter.get('/scheduled-messages', (_req, res) => {
  res.json(
    db
      .prepare('SELECT id, conversation_id AS conversationId, body AS text, due_at AS due, kind FROM scheduled_messages ORDER BY due_at')
      .all(),
  );
});

scheduledMessagesRouter.delete('/scheduled-messages/:id', (req, res) => {
  const { changes } = db.prepare('DELETE FROM scheduled_messages WHERE id = ?').run(req.params.id);
  if (changes) res.status(204).end();
  else res.status(404).json({ error: 'Nachricht nicht gefunden (vielleicht schon gesendet)' });
});
