import { Router } from 'express';
import { runTool } from '../tools.js';

export const toolsRouter = Router();

/**
 * Führt ein Chat-Werkzeug direkt aus, ohne Modell – zum Testen (`./apex tool <name> '<json>'`).
 * Body: die Argumente des Werkzeugs, z. B. `{"place": "Geisenheim"}`.
 */
toolsRouter.post('/tools/:name', async (req, res) => {
  const args = typeof req.body === 'object' && req.body !== null && !Array.isArray(req.body) ? req.body : {};
  const out = await runTool(req.params.name, args as Record<string, unknown>);
  res.type('application/json').send(out);
});
