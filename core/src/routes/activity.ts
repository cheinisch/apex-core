import { Router } from 'express';
import { agentName } from '../agentStatus.js';
import { listTraces } from '../traceStore.js';

export const activityRouter = Router();

/**
 * „Was geschah“: die letzten Agentenläufe, neueste zuerst.
 * `?limit=` (Standard 30, höchstens 200), `?agent=` (Agent-ID) → `ActivityEvent[]`.
 */
activityRouter.get('/activity', (req, res) => {
  const limit = Number(req.query.limit);
  const agent = typeof req.query.agent === 'string' && req.query.agent ? req.query.agent : undefined;
  res.json(
    listTraces({ limit: Number.isFinite(limit) ? limit : 30, agent }).map((t) => ({
      id: String(t.id),
      agent: agentName(t.agent),
      tool: t.agent,
      detail: t.task,
      durationMs: t.durationMs,
      ok: t.ok,
      at: t.startedAt,
      ...(t.model ? { model: t.model } : {}),
      ...(t.error ? { error: t.error } : {}),
    })),
  );
});
