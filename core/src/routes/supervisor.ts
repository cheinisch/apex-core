import { Router } from 'express';
import { BRIEFING_AGENTS, BRIEFING_GOAL, BRIEFING_STYLE, runSupervisor } from '../agents/supervisor.js';

export const supervisorRouter = Router();

/**
 * Supervisor: `{goal, agents?}` → `{answer, model, steps, skipped}`. Ohne `agents` plant das Modell selbst, welche
 * Arbeiter es startet; mit `agents` laufen genau diese gleichzeitig. 502, wenn Modell oder alle Quellen scheitern.
 */
supervisorRouter.post('/agents/supervisor', async (req, res) => {
  const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
  if (goal.length < 2) return res.status(400).json({ error: 'Ziel fehlt' });
  const raw = req.body?.agents;
  if (raw !== undefined && (!Array.isArray(raw) || raw.length > 10 || raw.some((a: unknown) => typeof a !== 'string'))) {
    return res.status(400).json({ error: '`agents` muss eine Liste mit höchstens 10 Namen sein' });
  }
  try {
    res.json(await runSupervisor(goal.slice(0, 2000), { agents: raw }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Morning Briefing: feste Quellen, feste Gliederung. Liest nur; es wird nichts geschrieben oder gesendet. */
supervisorRouter.post('/agents/briefing', async (_req, res) => {
  try {
    res.json(await runSupervisor(BRIEFING_GOAL, { agents: BRIEFING_AGENTS, style: BRIEFING_STYLE }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
