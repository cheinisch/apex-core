import { Router } from 'express';
import { runResearchAgent } from '../agents/research.js';
import { runCodeAgent } from '../agents/code.js';
import { SPECIALIST_IDS, runSpecialistAgent } from '../agents/specialists.js';
import { listAgents } from '../agentStatus.js';

export const agentsRouter = Router();

/** Status aller Agenten: laufend, bereit oder letzter Lauf fehlgeschlagen. */
agentsRouter.get('/agents', (_req, res) => res.json(listAgents()));

/** Programmier-Agent: `{task, language?}` → `{answer, model}` (Markdown mit Codeblock); 502 bei Fehler. */
agentsRouter.post('/agents/code', async (req, res) => {
  const task = typeof req.body?.task === 'string' ? req.body.task.trim() : '';
  const language = typeof req.body?.language === 'string' ? req.body.language.trim().slice(0, 40) : undefined;
  if (task.length < 3) return res.status(400).json({ error: 'Aufgabe fehlt' });
  try {
    res.json(await runCodeAgent(task, language || undefined));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Fachagenten (Wetter, Aktien, Nachrichten): `{query}` → `{answer, model}`; 502, wenn Daten oder Modell scheitern. */
for (const id of SPECIALIST_IDS) {
  agentsRouter.post(`/agents/${id}`, async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (query.length < 2) return res.status(400).json({ error: 'Frage fehlt' });
    try {
      res.json(await runSpecialistAgent(id, query));
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });
}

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
