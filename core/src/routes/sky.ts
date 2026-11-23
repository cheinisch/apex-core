import { Router } from 'express';
import { readSettings } from '../settingsStore.js';

export const skyRouter = Router();

// Interner Python-Tools-Dienst (tools/): Astronomie (offline berechnet) und Raketenstarts (Launch Library 2).
const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

const num = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** Astronomie für `?lat=&lon=`, ohne Angabe für den Heimatstandort aus den Einstellungen. */
skyRouter.get('/astronomy', async (req, res) => {
  const s = readSettings();
  if (s.astronomyEnabled === false) return res.status(404).json({ error: 'Astronomie ist in den Einstellungen abgeschaltet' });
  const lat = num(req.query.lat ?? s.homeLat);
  const lon = num(req.query.lon ?? s.homeLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Kein Standort: lat und lon angeben oder den Heimatstandort setzen' });
  }
  try {
    const r = await fetch(`${TOOLS_URL}/astronomy?lat=${lat}&lon=${lon}`);
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Astronomie-Berechnung nicht erreichbar' });
  }
});

/** Anstehende Raketenstarts; Anzahl aus `settings.launchesLimit` (Vorgabe 5) oder `?limit=`. */
skyRouter.get('/launches', async (req, res) => {
  const s = readSettings();
  if (s.launchesEnabled === false) return res.status(404).json({ error: 'Raketenstarts sind in den Einstellungen abgeschaltet' });
  const wanted = num(req.query.limit ?? s.launchesLimit);
  const limit = Number.isFinite(wanted) && wanted >= 1 && wanted <= 10 ? Math.round(wanted) : 5;
  try {
    const r = await fetch(`${TOOLS_URL}/launches?limit=${limit}`);
    if (!r.ok) throw new Error(String(r.status));
    res.json(await r.json());
  } catch {
    res.status(502).json({ error: 'Raketenstart-Daten nicht erreichbar' });
  }
});
