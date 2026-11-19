import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import type { Message, MessageRole } from '../types.js';

export const messagesRouter = Router();

interface ConversationRow { id: string; title: string; created_at: string }
interface MessageRow { id: string; conversation_id: string; role: MessageRole; content: string; model: string | null; created_at: string }

const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role,
  content: r.content,
  model: r.model ?? undefined,
  createdAt: r.created_at,
});

// Unterhaltungen anlegen und auflisten
messagesRouter.post('/conversations', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : '';
  const row: ConversationRow = { id: randomUUID(), title, created_at: new Date().toISOString() };
  db.prepare('INSERT INTO conversations (id, title, created_at) VALUES (@id, @title, @created_at)').run(row);
  res.status(201).json({ id: row.id, title: row.title, createdAt: row.created_at });
});

messagesRouter.get('/conversations', (_req, res) => {
  const rows = db
    .prepare('SELECT id, title, created_at FROM conversations ORDER BY created_at DESC LIMIT 100')
    .all() as ConversationRow[];
  res.json(rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at })));
});

// Titel umbenennen (z. B. automatisch erzeugter Titel zur ersten Frage)
messagesRouter.patch('/conversations/:id', (req, res) => {
  const conv = db.prepare('SELECT id, title, created_at FROM conversations WHERE id = ?').get(req.params.id) as ConversationRow | undefined;
  if (!conv) return res.status(404).json({ error: 'Unterhaltung nicht gefunden' });

  const { title } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title ist erforderlich' });
  }

  const next = title.trim().slice(0, 120);
  db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(next, req.params.id);
  res.json({ id: conv.id, title: next, createdAt: conv.created_at });
});

// Unterhaltung löschen (Nachrichten hängen per ON DELETE CASCADE daran)
messagesRouter.delete('/conversations/:id', (req, res) => {
  const result = db.prepare('DELETE FROM conversations WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Unterhaltung nicht gefunden' });
  res.status(204).end();
});

// Nachrichten einer Unterhaltung
messagesRouter.get('/conversations/:id/messages', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 500')
    .all(req.params.id) as MessageRow[];
  res.json(rows.map(toMessage));
});

messagesRouter.post('/conversations/:id/messages', (req, res) => {
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ?').get(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Unterhaltung nicht gefunden' });

  const { role, content, model } = req.body ?? {};
  if (!['system', 'user', 'assistant', 'error'].includes(role) || typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'role und content sind erforderlich' });
  }

  const row: MessageRow = {
    id: randomUUID(),
    conversation_id: req.params.id,
    role,
    content,
    model: typeof model === 'string' ? model : null,
    created_at: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, model, created_at) VALUES (@id, @conversation_id, @role, @content, @model, @created_at)',
  ).run(row);
  res.status(201).json(toMessage(row));
});
