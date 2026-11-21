import { Router } from 'express';
import { chromecastInterface, discoverChromecast, listNetworkInterfaces } from '../chromecast.js';

export const chromecastRouter = Router();

// Chromecast-Suche im Netz über den Tools-Dienst (mDNS). Nur lesend.
chromecastRouter.get('/chromecast', async (req, res) => {
  const raw = Number(req.query.timeout ?? 5);
  const timeout = Number.isFinite(raw) ? Math.min(15, Math.max(1, raw)) : 5;
  try {
    res.json(await discoverChromecast(timeout));
  } catch {
    res.status(502).json({ error: 'Chromecast-Suche nicht erreichbar' });
  }
});

// Netzwerkkarten für die Auswahl in den Einstellungen, plus die aktuell gewählte.
chromecastRouter.get('/network/interfaces', async (_req, res) => {
  try {
    res.json({ ...(await listNetworkInterfaces()), selected: chromecastInterface() });
  } catch {
    res.status(502).json({ error: 'Netzwerkkarten konnten nicht gelesen werden' });
  }
});
