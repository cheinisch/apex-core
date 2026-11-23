import { Router } from 'express';
import { readSettings } from '../settingsStore.js';

export const auroraRouter = Router();

// Interner Python-Tools-Dienst (tools/): Nordlicht-Lage über NOAA SWPC (Kp-Index, Vorhersage, Sonnenwind).
const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

/** Kp-Schwelle aus den Einstellungen (1 bis 9), sonst 7 – in Mitteleuropa ist Nordlicht erst ab etwa Kp 7 sichtbar. */
export function auroraMinKp(): number {
  const v = Number(readSettings().auroraMinKp);
  return Number.isFinite(v) && v >= 1 && v <= 9 ? v : 7;
}

export function auroraEnabled(): boolean {
  return readSettings().auroraEnabled !== false;
}

auroraRouter.get('/aurora', async (req, res) => {
  if (!auroraEnabled()) return res.status(404).json({ error: 'Nordlicht-Quelle ist in den Einstellungen abgeschaltet' });
  const q = Number(req.query.minKp);
  const minKp = Number.isFinite(q) && q >= 1 && q <= 9 ? q : auroraMinKp();

  try {
    const r = await fetch(`${TOOLS_URL}/aurora?min_kp=${encodeURIComponent(String(minKp))}`);
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Nordlicht-Daten nicht erreichbar' });
  }
});
