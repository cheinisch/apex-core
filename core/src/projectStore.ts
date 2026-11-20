import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { db } from './db.js';
import { PROJECTS_DIR } from './files.js';

/**
 * Projekte: Vorhaben mit verknüpften Aufgaben aus dem Aufgabenplaner. Mischform für Geschwindigkeit:
 *  - SQLite (Tabellen `projects` und `project_tasks`): Name, Status, Zeitstempel und Verknüpfungen.
 *    Die Liste braucht damit keine Dateizugriffe.
 *  - YAML (`data/projects/<ID>.yml`): die lange Beschreibung, nur im Detail gelesen.
 * Der Fortschritt (erledigt/gesamt) kommt aus dem Planer und wird nicht gespeichert.
 */

export const PROJECT_STATUSES = ['aktiv', 'pausiert', 'abgeschlossen'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const NAME_MAX = 120;
export const DESC_MAX = 2000;

const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

export interface ProjectSummary {
  id: string;
  name: string;
  status: ProjectStatus;
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Project extends ProjectSummary {
  description: string;
}

interface Row {
  id: string;
  name: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const fileOf = (id: string): string => path.join(PROJECTS_DIR, `${id}.yml`);
export const isSafeProjectId = (id: string): boolean => SAFE_ID.test(id);

export function cleanName(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim().slice(0, NAME_MAX);
}

export function cleanDescription(value: unknown): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, DESC_MAX);
}

export function cleanStatus(value: unknown): ProjectStatus | null {
  return PROJECT_STATUSES.includes(value as ProjectStatus) ? (value as ProjectStatus) : null;
}

function toSummary(r: Row, taskIds: string[]): ProjectSummary {
  return {
    id: r.id,
    name: r.name,
    status: r.status as ProjectStatus,
    taskIds,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Alle Projekte, neueste zuerst. Liest nur SQLite, keine Dateien. */
export function listProjects(): ProjectSummary[] {
  const rows = db
    .prepare('SELECT id, name, status, created_at, updated_at FROM projects ORDER BY created_at DESC')
    .all() as Row[];
  const links = db
    .prepare('SELECT project_id, task_id FROM project_tasks ORDER BY added_at')
    .all() as { project_id: string; task_id: string }[];
  const byProject = new Map<string, string[]>();
  for (const l of links) {
    const list = byProject.get(l.project_id) ?? [];
    list.push(l.task_id);
    byProject.set(l.project_id, list);
  }
  return rows.map((r) => toSummary(r, byProject.get(r.id) ?? []));
}

function readDescription(id: string): string {
  const file = fileOf(id);
  if (!fs.existsSync(file)) return '';
  try {
    const data = parse(fs.readFileSync(file, 'utf8')) as { description?: unknown } | null;
    return typeof data?.description === 'string' ? data.description : '';
  } catch {
    return '';
  }
}

function writeDescription(id: string, description: string): void {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const file = fileOf(id);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, stringify({ id, description }, { lineWidth: 0 }));
  fs.renameSync(tmp, file);
}

/** Ein Projekt mit Beschreibung (aus der YAML-Datei). `null`, wenn es das Projekt nicht gibt. */
export function getProject(id: string): Project | null {
  if (!isSafeProjectId(id)) return null;
  const r = db
    .prepare('SELECT id, name, status, created_at, updated_at FROM projects WHERE id = ?')
    .get(id) as Row | undefined;
  if (!r) return null;
  const taskIds = (
    db.prepare('SELECT task_id FROM project_tasks WHERE project_id = ? ORDER BY added_at').all(id) as { task_id: string }[]
  ).map((x) => x.task_id);
  return { ...toSummary(r, taskIds), description: readDescription(id) };
}

export function createProject(input: { name: string; description: string; status: ProjectStatus }): Project {
  const id = randomUUID();
  const now = new Date().toISOString();
  writeDescription(id, input.description);
  db.prepare('INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    input.name,
    input.status,
    now,
    now,
  );
  return getProject(id) as Project;
}

export function updateProject(
  id: string,
  patch: { name?: string; status?: ProjectStatus; description?: string },
): Project | null {
  const current = getProject(id);
  if (!current) return null;
  db.prepare('UPDATE projects SET name = ?, status = ?, updated_at = ? WHERE id = ?').run(
    patch.name ?? current.name,
    patch.status ?? current.status,
    new Date().toISOString(),
    id,
  );
  if (patch.description !== undefined) writeDescription(id, patch.description);
  return getProject(id);
}

export function deleteProject(id: string): boolean {
  if (!isSafeProjectId(id)) return false;
  const removed = db.transaction(() => {
    db.prepare('DELETE FROM project_tasks WHERE project_id = ?').run(id);
    return db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
  })();
  const file = fileOf(id);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  return removed;
}

/** Verknüpft eine Planer-Aufgabe mit dem Projekt. Die Aufgabe selbst bleibt im Planer. */
export function linkTask(projectId: string, taskId: string): boolean {
  if (!getProject(projectId)) return false;
  const now = new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO project_tasks (project_id, task_id, added_at) VALUES (?, ?, ?)').run(
    projectId,
    taskId,
    now,
  );
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now, projectId);
  return true;
}

export function unlinkTask(projectId: string, taskId: string): boolean {
  if (!getProject(projectId)) return false;
  db.prepare('DELETE FROM project_tasks WHERE project_id = ? AND task_id = ?').run(projectId, taskId);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), projectId);
  return true;
}

/** Fortschritt aus den Planer-Aufgaben: nur Aufgaben, die es dort noch gibt, zählen mit. */
export function progressOf(
  taskIds: string[],
  tasksById: Map<string, { done: boolean }>,
): { done: number; total: number } {
  const found = taskIds.map((id) => tasksById.get(id)).filter((t): t is { done: boolean } => !!t);
  return { done: found.filter((t) => t.done).length, total: found.length };
}
