import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import {
  EMPTY_FLOW, getTask, listTasks, parseDue, removeTask, validateFlow, writeTask,
} from '../taskStore.js';
import type { Task, TaskFlow } from '../types.js';

export const tasksRouter = Router();

/** Zeile aus der früheren SQLite-Tabelle `tasks` (nur noch für den einmaligen Import). */
interface LegacyTaskRow { id: string; title: string; due: string | null; done: number; flow: string; created_at: string; updated_at: string }

/**
 * Einmaliger Import: Aufgaben aus der früheren SQLite-Tabelle in YAML-Dateien übernehmen,
 * danach die Zeile entfernen. Ist eine Datei bereits vorhanden, gilt die Datei.
 */
function importLegacyTasks(): void {
  const rows = db.prepare('SELECT * FROM tasks').all() as LegacyTaskRow[];
  for (const r of rows) {
    if (!getTask(r.id)) {
      let flow: TaskFlow = EMPTY_FLOW;
      try {
        flow = validateFlow(JSON.parse(r.flow)) ?? EMPTY_FLOW;
      } catch {
        flow = EMPTY_FLOW;
      }
      writeTask({ id: r.id, title: r.title, due: r.due, done: r.done === 1, flow, createdAt: r.created_at, updatedAt: r.updated_at });
    }
    db.prepare('DELETE FROM tasks WHERE id = ?').run(r.id);
  }
  if (rows.length) console.log(`${rows.length} Aufgabe(n) aus der Datenbank nach data/tasks übernommen.`);
}

try {
  importLegacyTasks();
} catch (err) {
  console.warn(`Aufgaben-Import fehlgeschlagen: ${(err as Error).message}`);
}

tasksRouter.get('/tasks', (_req, res) => {
  res.json(listTasks());
});

tasksRouter.post('/tasks', (req, res) => {
  const { title, due, flow } = req.body ?? {};
  const parsedDue = parseDue(due);
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title ist erforderlich' });
  }
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });
  const parsedFlow = flow === undefined || flow === null ? EMPTY_FLOW : validateFlow(flow);
  if (!parsedFlow) return res.status(400).json({ error: 'flow ist ungültig' });

  const now = new Date().toISOString();
  const task: Task = {
    id: randomUUID(),
    title: title.trim(),
    due: parsedDue,
    done: false,
    flow: parsedFlow,
    createdAt: now,
    updatedAt: now,
  };
  writeTask(task);
  res.status(201).json(task);
});

tasksRouter.patch('/tasks/:id', (req, res) => {
  const existing = getTask(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });

  const { title, due, done, flow } = req.body ?? {};
  const parsedDue = due === undefined ? existing.due : parseDue(due);
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });
  const parsedFlow = flow === undefined ? existing.flow : flow === null ? EMPTY_FLOW : validateFlow(flow);
  if (!parsedFlow) return res.status(400).json({ error: 'flow ist ungültig' });

  const updated: Task = {
    ...existing,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    due: parsedDue,
    done: typeof done === 'boolean' ? done : existing.done,
    flow: parsedFlow,
    updatedAt: new Date().toISOString(),
  };
  writeTask(updated);
  res.json(updated);
});

tasksRouter.delete('/tasks/:id', (req, res) => {
  if (!removeTask(req.params.id)) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });
  res.status(204).end();
});
