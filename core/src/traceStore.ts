import { db } from './db.js';

/**
 * Spuren der Agentenläufe: eine Zeile je Lauf (append-only), geschrieben von `beginRun()` in agentStatus.ts.
 * Daraus entsteht `GET /activity` („Was geschah“) und eine Datengrundlage, um zu sehen, welcher Agent
 * mit welchem Modell wie oft scheitert. Es bleiben die letzten `KEEP` Zeilen.
 */
const KEEP = 2000;

export interface Trace {
  id: number;
  agent: string;
  task: string;
  model: string | null;
  startedAt: string;
  durationMs: number;
  ok: boolean;
  error: string | null;
}

interface TraceRow { id: number; agent: string; task: string; model: string | null; started_at: string; duration_ms: number; ok: number; error: string | null }

const insert = db.prepare(
  'INSERT INTO traces (agent, task, model, started_at, duration_ms, ok, error) VALUES (@agent, @task, @model, @started_at, @duration_ms, @ok, @error)',
);
const prune = db.prepare('DELETE FROM traces WHERE id <= (SELECT MAX(id) FROM traces) - ?');

export function recordTrace(t: { agent: string; task: string; model?: string | null; startedAt: number; durationMs: number; ok: boolean; error?: string }): void {
  insert.run({
    agent: t.agent,
    task: t.task.slice(0, 300),
    model: t.model ?? null,
    started_at: new Date(t.startedAt).toISOString(),
    duration_ms: Math.max(0, Math.round(t.durationMs)),
    ok: t.ok ? 1 : 0,
    error: t.error ? t.error.slice(0, 300) : null,
  });
  prune.run(KEEP);
}

/** Neueste zuerst; optional nur ein Agent. */
export function listTraces(opts: { limit?: number; agent?: string } = {}): Trace[] {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 30), 1), 200);
  const rows = (opts.agent
    ? db.prepare('SELECT * FROM traces WHERE agent = ? ORDER BY id DESC LIMIT ?').all(opts.agent, limit)
    : db.prepare('SELECT * FROM traces ORDER BY id DESC LIMIT ?').all(limit)) as TraceRow[];
  return rows.map((r) => ({
    id: r.id,
    agent: r.agent,
    task: r.task,
    model: r.model,
    startedAt: r.started_at,
    durationMs: r.duration_ms,
    ok: r.ok === 1,
    error: r.error,
  }));
}
