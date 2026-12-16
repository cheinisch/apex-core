import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { getProject } from '../projectStore.js';
import type { Message, MessageRole } from '../types.js';

export const messagesRouter = Router();

interface ConversationRow { id: string; title: string; created_at: string; project_id?: string | null }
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
  const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : null;
  if (projectId && !getProject(projectId)) return res.status(400).json({ error: 'Projekt nicht gefunden' });
  const row: ConversationRow = { id: randomUUID(), title, created_at: new Date().toISOString(), project_id: projectId };
  db.prepare('INSERT INTO conversations (id, title, created_at, project_id) VALUES (@id, @title, @created_at, @project_id)').run(row);
  res.status(201).json({ id: row.id, title: row.title, createdAt: row.created_at, projectId });
});

messagesRouter.get('/conversations', (_req, res) => {
  const rows = db
    // Leere Unterhaltungen (ohne Nachricht) werden nicht gelistet.
    .prepare(`SELECT id, title, created_at, project_id FROM conversations c
      WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
      ORDER BY created_at DESC LIMIT 100`)
    .all() as ConversationRow[];
  res.json(rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at, projectId: r.project_id ?? null })));
});

// Titel umbenennen (z. B. automatisch erzeugter Titel zur ersten Frage)
messagesRouter.patch('/conversations/:id', (req, res) => {
  const conv = db.prepare('SELECT id, title, created_at, project_id FROM conversations WHERE id = ?').get(req.params.id) as ConversationRow | undefined;
  if (!conv) return res.status(404).json({ error: 'Unterhaltung nicht gefunden' });

  const { title, projectId } = req.body ?? {};
  const hasTitle = title !== undefined;
  const hasProject = projectId !== undefined;
  if (!hasTitle && !hasProject) return res.status(400).json({ error: 'title oder projectId ist erforderlich' });
  if (hasTitle && (typeof title !== 'string' || !title.trim())) {
    return res.status(400).json({ error: 'title ist erforderlich' });
  }
  if (hasProject && projectId !== null && (typeof projectId !== 'string' || !getProject(projectId))) {
    return res.status(400).json({ error: 'Projekt nicht gefunden' });
  }

  const next = hasTitle ? (title as string).trim().slice(0, 120) : conv.title;
  const nextProject = hasProject ? (projectId as string | null) : (conv.project_id ?? null);
  db.prepare('UPDATE conversations SET title = ?, project_id = ? WHERE id = ?').run(next, nextProject, req.params.id);
  res.json({ id: conv.id, title: next, createdAt: conv.created_at, projectId: nextProject });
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
    .prepare('SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 500) ORDER BY created_at ASC')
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
