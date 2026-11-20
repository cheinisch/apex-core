import { Router } from 'express';

export const warningsRouter = Router();

// Interner Python-Tools-Dienst (tools/): DWD-Wetterwarnungen (Bright Sky) + Bevölkerungsschutz-
// Warnungen (MoWaS/KATWARN/BIWAPP/LHP über die NINA/BBK-API).
const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

warningsRouter.get('/warnings', async (req, res) => {
  const { lat, lon } = req.query;
  if (typeof lat !== 'string' || typeof lon !== 'string' || !lat.trim() || !lon.trim()) {
    return res.status(400).json({ error: 'lat und lon sind erforderlich' });
  }

  try {
    const url = `${TOOLS_URL}/warnings?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Warnungen nicht erreichbar' });
  }
});
