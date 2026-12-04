import { Router, type Response } from 'express';
import { db } from '../db.js';
import { runningTasks } from '../taskRuns.js';

/*
 * Aufgabenplaner: Die Aufgaben selbst (YAML-Dateien, Prüfung der Abläufe, Sortierung) führt der
 * Python-Dienst `tools/` unter /planner aus. Dieser Router reicht nur durch und übersetzt Fehler.
 * Die Form der Antworten bleibt unverändert (siehe AGENTS.md, API-Vertrag).
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

export const tasksRouter = Router();

interface Forwarded { status: number; data: unknown }

async function forward(method: string, path: string, body?: unknown): Promise<Forwarded> {
  const res = await fetch(`${TOOLS_URL}/planner${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function send(res: Response, r: Forwarded): void {
  if (r.status === 204) {
    res.status(204).end();
    return;
  }
  if (r.status >= 400) {
    const detail = (r.data as { detail?: unknown })?.detail;
    res.status(r.status).json({ error: typeof detail === 'string' ? detail : `Fehler ${r.status}` });
    return;
  }
  res.status(r.status).json(r.data);
}

async function handle(res: Response, fn: () => Promise<Forwarded>): Promise<void> {
  try {
    send(res, await fn());
  } catch {
    res.status(502).json({ error: 'Aufgaben-Dienst (tools) nicht erreichbar' });
  }
}

tasksRouter.get('/tasks/running', (_req, res) => res.json(runningTasks()));
tasksRouter.get('/tasks', (_req, res) => handle(res, () => forward('GET', '/tasks')));
tasksRouter.post('/tasks', (req, res) => handle(res, () => forward('POST', '/tasks', req.body ?? {})));
tasksRouter.patch('/tasks/:id', (req, res) =>
  handle(res, () => forward('PATCH', `/tasks/${encodeURIComponent(req.params.id)}`, req.body ?? {})),
);
tasksRouter.delete('/tasks/:id', (req, res) =>
  handle(res, () => forward('DELETE', `/tasks/${encodeURIComponent(req.params.id)}`)),
);

/** Zeile aus der früheren SQLite-Tabelle `tasks` (nur noch für den einmaligen Import). */
interface LegacyTaskRow { id: string; title: string; due: string | null; done: number; flow: string; created_at: string; updated_at: string }

/**
 * Einmaliger Import: Aufgaben aus der früheren SQLite-Tabelle an den Planer übergeben, danach die Zeile
 * entfernen. Schlägt ein Eintrag fehl (z. B. tools nicht erreichbar), bleibt er stehen und wird beim nächsten Start versucht.
 */
export async function importLegacyTasks(): Promise<void> {
  const rows = db.prepare('SELECT * FROM tasks').all() as LegacyTaskRow[];
  for (const r of rows) {
    let flow: unknown = null;
    try {
      flow = JSON.parse(r.flow);
    } catch {
      flow = null;
    }
    const { status } = await forward('POST', '/tasks/import', {
      id: r.id,
      title: r.title,
      due: r.due,
      done: r.done === 1,
      flow,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });
    if (status >= 400) throw new Error(`Import von ${r.id} abgelehnt (${status})`);
    db.prepare('DELETE FROM tasks WHERE id = ?').run(r.id);
  }
  if (rows.length) console.log(`${rows.length} Aufgabe(n) aus der Datenbank an den Planer übergeben.`);
}

importLegacyTasks().catch((err) => console.warn(`Aufgaben-Import fehlgeschlagen: ${(err as Error).message}`));
