import fs from 'node:fs';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { TASKS_DIR } from './files.js';
import type { FlowEdge, FlowNode, Task, TaskFlow } from './types.js';

/**
 * Speicher der Aufgaben: eine YAML-Datei je Aufgabe unter `data/tasks/<ID>.yml`
 * (Ordner über APEX_FILES_DIR, Container: /data/tasks). Die Dateien sind die einzige Quelle.
 */

export const EMPTY_FLOW: TaskFlow = { nodes: [], edges: [] };
const MAX_NODES = 50;
const MAX_EDGES = 100;
const MAX_FLOW_CHARS = 50_000;
const HANDLES: FlowEdge['h'][] = ['default', 'true', 'false'];
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

export const isSafeTaskId = (id: string): boolean => SAFE_ID.test(id);

/** Prüft einen Ablauf (Bausteine und Verbindungen). `undefined` heißt ungültig. */
export function validateFlow(value: unknown): TaskFlow | undefined {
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
export function parseDue(value: unknown): string | null | undefined {
  if (value === null || value === '' || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

const fileOf = (id: string): string => path.join(TASKS_DIR, `${id}.yml`);

/** Liest eine Aufgabendatei; ungültige Dateien werden übersprungen und gemeldet. */
function readFile(file: string): Task | null {
  try {
    const data = parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') throw new Error('kein Objekt');
    const { id, title, due, done, flow, createdAt, updatedAt } = data;
    const parsedDue = parseDue(due instanceof Date ? due.toISOString() : due);
    if (typeof id !== 'string' || !isSafeTaskId(id)) throw new Error('ungültige id');
    if (typeof title !== 'string' || !title.trim()) throw new Error('ungültiger Titel');
    if (parsedDue === undefined || typeof done !== 'boolean') throw new Error('ungültige Felder');
    return {
      id,
      title,
      due: parsedDue,
      done,
      flow: validateFlow(flow) ?? EMPTY_FLOW,
      createdAt: String(createdAt ?? ''),
      updatedAt: String(updatedAt ?? ''),
    };
  } catch (err) {
    console.warn(`Aufgabe übersprungen (${path.basename(file)}): ${(err as Error).message}`);
    return null;
  }
}

/** Alle Aufgaben, offene zuerst, dann nach Fälligkeit (ohne Termin ans Ende), danach nach Anlage. */
export function listTasks(): Task[] {
  if (!fs.existsSync(TASKS_DIR)) return [];
  const tasks = fs
    .readdirSync(TASKS_DIR)
    .filter((f) => f.endsWith('.yml'))
    .map((f) => readFile(path.join(TASKS_DIR, f)))
    .filter((t): t is Task => t !== null);
  return tasks.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if ((a.due === null) !== (b.due === null)) return a.due === null ? 1 : -1;
    if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

export function getTask(id: string): Task | null {
  if (!isSafeTaskId(id)) return null;
  const file = fileOf(id);
  return fs.existsSync(file) ? readFile(file) : null;
}

/** Schreibt die Aufgabe atomar (erst Zwischendatei, dann umbenennen). */
export function writeTask(task: Task): void {
  fs.mkdirSync(TASKS_DIR, { recursive: true });
  const file = fileOf(task.id);
  const tmp = `${file}.tmp`;
  const doc = {
    id: task.id,
    title: task.title,
    due: task.due,
    done: task.done,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    flow: task.flow,
  };
  fs.writeFileSync(tmp, stringify(doc, { lineWidth: 0 }));
  fs.renameSync(tmp, file);
}

export function removeTask(id: string): boolean {
  if (!isSafeTaskId(id)) return false;
  const file = fileOf(id);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}
