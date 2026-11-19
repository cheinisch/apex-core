import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import type { Memory } from '../types.js';

export const memoriesRouter = Router();

interface MemoryRow { id: string; title: string; content: string; tags: string; source: string; created_at: string; updated_at: string }

const toMemory = (r: MemoryRow): Memory => ({
  id: r.id,
  title: r.title,
  content: r.content,
  tags: JSON.parse(r.tags) as string[],
  source: r.source,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

memoriesRouter.get('/memories', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const rows = q
    ? (db
        .prepare('SELECT * FROM memories WHERE title LIKE ? OR content LIKE ? ORDER BY created_at DESC LIMIT 200')
        .all(`%${q}%`, `%${q}%`) as MemoryRow[])
    : (db.prepare('SELECT * FROM memories ORDER BY created_at DESC LIMIT 200').all() as MemoryRow[]);
  res.json(rows.map(toMemory));
});

memoriesRouter.post('/memories', (req, res) => {
  const { title, content, tags } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim() || typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'title und content sind erforderlich' });
  }
  const now = new Date().toISOString();
  const row: MemoryRow = {
    id: randomUUID(),
    title: title.trim(),
    content: content.trim(),
    tags: JSON.stringify(Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : []),
    source: 'manual',
    created_at: now,
    updated_at: now,
  };
  db.prepare(
    'INSERT INTO memories (id, title, content, tags, source, created_at, updated_at) VALUES (@id, @title, @content, @tags, @source, @created_at, @updated_at)',
  ).run(row);
  res.status(201).json(toMemory(row));
});

memoriesRouter.patch('/memories/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM memories WHERE id = ?').get(req.params.id) as MemoryRow | undefined;
  if (!existing) return res.status(404).json({ error: 'Erinnerung nicht gefunden' });

  const { title, content, tags } = req.body ?? {};
  const updated: MemoryRow = {
    ...existing,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    content: typeof content === 'string' && content.trim() ? content.trim() : existing.content,
    tags: Array.isArray(tags) ? JSON.stringify(tags.filter((t) => typeof t === 'string')) : existing.tags,
    updated_at: new Date().toISOString(),
  };
  db.prepare('UPDATE memories SET title = @title, content = @content, tags = @tags, updated_at = @updated_at WHERE id = @id').run(updated);
  res.json(toMemory(updated));
});

memoriesRouter.delete('/memories/:id', (req, res) => {
  const info = db.prepare('DELETE FROM memories WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Erinnerung nicht gefunden' });
  res.status(204).end();
});
