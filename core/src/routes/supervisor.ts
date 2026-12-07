import { Router } from 'express';
import { BRIEFING_AGENTS, BRIEFING_GOAL, BRIEFING_STYLE, frameBriefing, runSupervisor } from '../agents/supervisor.js';
import { deliver } from '../comm.js';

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

/**
 * Morning Briefing: feste Quellen, feste Gliederung. Der Supervisor liest nur. Mit `{deliver: true}` stellt der Core das
 * Ergebnis danach über die Kommunikation zu (Telegram, Web, App); `delivery` nennt das Ergebnis des Versands.
 */
supervisorRouter.post('/agents/briefing', async (req, res) => {
  try {
    const result = await runSupervisor(BRIEFING_GOAL, { agents: BRIEFING_AGENTS, style: BRIEFING_STYLE });
    if (result.answer) result.answer = frameBriefing(result.answer);
    if (req.body?.deliver !== true || !result.answer) return res.json(result);
    const n = await deliver({ title: 'Morning Briefing', text: result.answer, kind: 'briefing' });
    res.json({ ...result, delivery: { channels: n.channels, telegram: n.telegram, fallback: n.fallback, error: n.error } });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
