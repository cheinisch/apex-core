import { Router } from 'express';
import { readSettings } from '../settingsStore.js';
import { proxyToolsGet } from '../toolsProxy.js';

export const auroraRouter = Router();

// Nordlicht-Lage über NOAA SWPC (Kp-Index, Vorhersage, Sonnenwind) kommt vom Tools-Dienst (tools/).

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

  await proxyToolsGet(res, `/aurora?min_kp=${encodeURIComponent(String(minKp))}`, 'Nordlicht-Daten nicht erreichbar');
});
