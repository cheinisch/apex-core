import { Router } from 'express';
import { runResearchAgent } from '../agents/research.js';
import { listAgents } from '../agentStatus.js';
import { settingsModel } from '../ollama.js';

export const agentsRouter = Router();

/** Status aller Agenten: laufend, bereit oder letzter Lauf fehlgeschlagen. */
agentsRouter.get('/agents', (_req, res) => res.json(listAgents(settingsModel())));

/** Recherche-Agent: `{query}` → `{answer, sources, model}`; 502, wenn Suche oder Modell scheitert. */
agentsRouter.post('/agents/research', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (query.length < 2) return res.status(400).json({ error: 'Frage fehlt' });
  try {
    res.json(await runResearchAgent(query));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
