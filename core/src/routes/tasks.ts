import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import type { FlowEdge, FlowNode, Task, TaskFlow } from '../types.js';

export const tasksRouter = Router();

interface TaskRow { id: string; title: string; due: string | null; done: number; flow: string; created_at: string; updated_at: string }

const EMPTY_FLOW: TaskFlow = { nodes: [], edges: [] };
const MAX_NODES = 50;
const MAX_EDGES = 100;
const MAX_FLOW_CHARS = 50_000;
const HANDLES: FlowEdge['h'][] = ['default', 'true', 'false'];

const toTask = (r: TaskRow): Task => ({
  id: r.id,
  title: r.title,
  due: r.due,
  done: r.done === 1,
  flow: parseFlowText(r.flow),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Gespeicherten Ablauf lesen; kaputtes JSON gilt als leerer Ablauf. */
function parseFlowText(text: string): TaskFlow {
  try {
    return validateFlow(JSON.parse(text)) ?? EMPTY_FLOW;
  } catch {
    return EMPTY_FLOW;
  }
}

/** Prüft einen Ablauf (Bausteine und Verbindungen). `undefined` heißt ungültig. */
function validateFlow(value: unknown): TaskFlow | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { nodes, edges } = value as { nodes?: unknown; edges?: unknown };
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return undefined;
  if (nodes.length > MAX_NODES || edges.length > MAX_EDGES) return undefined;

  const ids = new Set<string>();
  const outNodes: FlowNode[] = [];
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object') return undefined;
    const { id, type, x, y, config } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 64) return undefined;
    if (typeof type !== 'string' || !type || type.length > 64) return undefined;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    if (ids.has(id)) return undefined;
    ids.add(id);
    outNodes.push({
      id,
      type,
      x: Math.round(x),
      y: Math.round(y),
      config: config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>) : {},
    });
  }

  const outEdges: FlowEdge[] = [];
  for (const raw of edges) {
    const { s, t, h } = (raw ?? {}) as Record<string, unknown>;
    if (typeof s !== 'string' || typeof t !== 'string' || s === t) return undefined;
    if (!ids.has(s) || !ids.has(t)) return undefined;
    const handle = h === undefined ? 'default' : h;
    if (!HANDLES.includes(handle as FlowEdge['h'])) return undefined;
    outEdges.push({ s, t, h: handle as FlowEdge['h'] });
  }

  const flow: TaskFlow = { nodes: outNodes, edges: outEdges };
  return JSON.stringify(flow).length > MAX_FLOW_CHARS ? undefined : flow;
}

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
  const { title, due, flow } = req.body ?? {};
  const parsedDue = parseDue(due);
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'title ist erforderlich' });
  }
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });
  const parsedFlow = flow === undefined || flow === null ? EMPTY_FLOW : validateFlow(flow);
  if (!parsedFlow) return res.status(400).json({ error: 'flow ist ungültig' });

  const now = new Date().toISOString();
  const row: TaskRow = {
    id: randomUUID(),
    title: title.trim(),
    due: parsedDue,
    done: 0,
    flow: JSON.stringify(parsedFlow),
    created_at: now,
    updated_at: now,
  };
  db.prepare(
    'INSERT INTO tasks (id, title, due, done, flow, created_at, updated_at) VALUES (@id, @title, @due, @done, @flow, @created_at, @updated_at)',
  ).run(row);
  res.status(201).json(toTask(row));
});

tasksRouter.patch('/tasks/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as TaskRow | undefined;
  if (!existing) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });

  const { title, due, done, flow } = req.body ?? {};
  const parsedDue = due === undefined ? existing.due : parseDue(due);
  if (parsedDue === undefined) return res.status(400).json({ error: 'due ist kein gültiges Datum' });
  const parsedFlow = flow === undefined ? null : flow === null ? EMPTY_FLOW : validateFlow(flow);
  if (flow !== undefined && !parsedFlow) return res.status(400).json({ error: 'flow ist ungültig' });

  const updated: TaskRow = {
    ...existing,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    due: parsedDue,
    done: typeof done === 'boolean' ? (done ? 1 : 0) : existing.done,
    flow: parsedFlow ? JSON.stringify(parsedFlow) : existing.flow,
    updated_at: new Date().toISOString(),
  };
  db.prepare(
    'UPDATE tasks SET title = @title, due = @due, done = @done, flow = @flow, updated_at = @updated_at WHERE id = @id',
  ).run(updated);
  res.json(toTask(updated));
});

tasksRouter.delete('/tasks/:id', (req, res) => {
  const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });
  res.status(204).end();
});
