import { Router } from 'express';
import { toolsGet, vaneModels, vaneUrl } from '../tools.js';

export const vaneRouter = Router();

/** Verbindung zu Vane prüfen (Adresse aus den Einstellungen): `{providers, chatModel, embedModel}`; 502, wenn nicht erreichbar. */
vaneRouter.get('/vane/status', async (_req, res) => {
  const url = vaneUrl();
  if (!url) return res.status(400).json({ error: 'Keine Vane-Adresse hinterlegt' });
  try {
    const params = new URLSearchParams({ url, ...vaneModels() });
    res.json(await toolsGet(`/vane/status?${params.toString()}`));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
