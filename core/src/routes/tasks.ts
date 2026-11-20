import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import type { Task } from '../types.js';

export const tasksRouter = Router();

interface TaskRow { id: string; title: string; due: string | null; done: number; created_at: string; updated_at: string }

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  due: r.due,
  done: r.done === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Gültiges Fälligkeitsdatum als ISO-Text, `null` für „ohne Termin“, sonst `undefined` (ungültig). */
function parseDue(value: unknown): string | null | undefined {
  if (value === null || value === '' || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

// Offene zuerst, dann nach Fälligkeit (ohne Termin ans Ende), danach nach Anlage.
tasksRouter.get('/tasks', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM tasks ORDER BY done ASC, (due IS NULL) ASC, due ASC, created_at DESC LIMIT 500`,
    )
    .all() as TaskRow[];
  res.json(rows.map(toTask));
});

tasksRouter.post('/tasks', (req, res) => {
  const { title, due } = req.body ?? {};
  const parsedDue = parseDue(due);
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title ist erforderlich' });
  }
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });

  const now = new Date().toISOString();
  const row: TaskRow = {
    id: randomUUID(),
    title: title.trim(),
    due: parsedDue,
    done: 0,
    created_at: now,
    updated_at: now,
  };
  db.prepare(
    'INSERT INTO tasks (id, title, due, done, created_at, updated_at) VALUES (@id, @title, @due, @done, @created_at, @updated_at)',
  ).run(row);
  res.status(201).json(toTask(row));
});

tasksRouter.patch('/tasks/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as TaskRow | undefined;
  if (!existing) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });

  const { title, due, done } = req.body ?? {};
  const parsedDue = due === undefined ? existing.due : parseDue(due);
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });

  const updated: TaskRow = {
    ...existing,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    due: parsedDue,
    done: typeof done === 'boolean' ? (done ? 1 : 0) : existing.done,
    updated_at: new Date().toISOString(),
  };
  db.prepare(
    'UPDATE tasks SET title = @title, due = @due, done = @done, updated_at = @updated_at WHERE id = @id',
  ).run(updated);
  res.json(toTask(updated));
});

tasksRouter.delete('/tasks/:id', (req, res) => {
  const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });
  res.status(204).end();
});
