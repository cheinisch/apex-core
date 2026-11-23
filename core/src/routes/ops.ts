import { Router } from 'express';
import { runOpsAgent } from '../agents/ops.js';

export const opsRouter = Router();

/**
 * OPS-Agent (Projektmanager): `{question}` → `{answer, model, actions}`. `actions` sind die Änderungen, die der Agent
 * vorgeschlagen und der Core ausgeführt hat (`ok` und `detail` je Eintrag). 502, wenn Modell oder Planer scheitern.
 */
opsRouter.post('/agents/ops', async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (question.length < 2) return res.status(400).json({ error: 'Frage fehlt' });
  try {
    res.json(await runOpsAgent(question.slice(0, 2000)));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
