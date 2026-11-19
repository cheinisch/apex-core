import { Router } from 'express';

export const weatherRouter = Router();

// Interner Python-Tools-Dienst (tools/), der Bright Sky/DWD anspricht.
const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

weatherRouter.get('/weather', async (req, res) => {
  const { lat, lon } = req.query;
  if (typeof lat !== 'string' || typeof lon !== 'string' || !lat.trim() || !lon.trim()) {
    return res.status(400).json({ error: 'lat und lon sind erforderlich' });
  }

  try {
    const url = `${TOOLS_URL}/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Wetterdienst nicht erreichbar' });
  }
});
