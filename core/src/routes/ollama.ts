import { Router } from 'express';
import { activePhase } from './chat.js';
import { capabilities, running, tags, version, ollamaUrl, settingsAvailable, settingsModel } from '../ollama.js';
import { isLoading } from '../ollamaWatch.js';

export const ollamaRouter = Router();

/** Kurzstatus für den Modell-Punkt im Dashboard: erreichbar, geladene Modelle, laufende Phase. */
ollamaRouter.get('/ollama/status', async (_req, res) => {
  const base = ollamaUrl();
  const model = settingsModel();
  if (!base) {
    return res.json({ configured: false, reachable: null, model, available: settingsAvailable(), loaded: [], loading: false, phase: 'idle' });
  }
  const r = await running(base);
  res.json({
    configured: true,
    reachable: r.reachable,
    model,
    available: settingsAvailable(),
    loaded: r.names,
    loading: isLoading(),
    phase: activePhase(),
  });
});

/** Modellliste mit Fähigkeiten, für die Einstellungen. */
ollamaRouter.get('/ollama/models', async (_req, res) => {
  const base = ollamaUrl();
  if (!base) return res.status(400).json({ error: 'Keine Ollama-Adresse hinterlegt' });
  try {
    const list = await tags(base);
    const caps = await Promise.all(list.map((m) => capabilities(base, m.name)));
    res.json({
      version: await version(base),
      models: list.map((m, i) => ({ ...m, capabilities: caps[i] })),
    });
  } catch (e) {
    res.status(502).json({ error: `Ollama nicht erreichbar: ${(e as Error).message}` });
  }
});
