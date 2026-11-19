import { Router } from 'express';

export const geocodeRouter = Router();

// Interner Python-Tools-Dienst (tools/), der Adressen über Nominatim/OpenStreetMap auflöst.
const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

geocodeRouter.get('/geocode', async (req, res) => {
  const { q } = req.query;
  if (typeof q !== 'string' || q.trim().length < 2) {
    return res.status(400).json({ error: 'q (mind. 2 Zeichen) ist erforderlich' });
  }

  try {
    const url = `${TOOLS_URL}/geocode?q=${encodeURIComponent(q)}`;
    const r = await fetch(url);
    if (r.status === 404) return res.status(404).json({ error: 'Adresse nicht gefunden' });
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Geocoding nicht erreichbar' });
  }
});
