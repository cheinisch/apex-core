import { Router } from 'express';
import { readSettings } from '../settingsStore.js';
import { proxyToolsGet } from '../toolsProxy.js';

export const skyRouter = Router();

// Astronomie (offline berechnet) und Raketenstarts (Launch Library 2) kommen vom Tools-Dienst (tools/).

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
  await proxyToolsGet(res, `/astronomy?lat=${lat}&lon=${lon}`, 'Astronomie-Berechnung nicht erreichbar');
});

/** Mondabstände: Entfernung Erde–Mond, Phasen, Abstand zu Planeten/Sternen (`?target=` ein Ziel, `?days=` bis 60); ohne lat/lon Heimatstandort. */
skyRouter.get('/astronomy/moon', async (req, res) => {
  const s = readSettings();
  if (s.astronomyEnabled === false) return res.status(404).json({ error: 'Astronomie ist in den Einstellungen abgeschaltet' });
  const lat = num(req.query.lat ?? s.homeLat);
  const lon = num(req.query.lon ?? s.homeLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Kein Standort: lat und lon angeben oder den Heimatstandort setzen' });
  }
  const days = Math.min(60, Math.max(1, Math.round(num(req.query.days) || 30)));
  const target = typeof req.query.target === 'string' && req.query.target.trim() ? `&target=${encodeURIComponent(req.query.target.trim().slice(0, 40))}` : '';
  await proxyToolsGet(res, `/astronomy/moon?lat=${lat}&lon=${lon}&days=${days}${target}`, 'Astronomie-Berechnung nicht erreichbar');
});

/** Anstehende Raketenstarts; Anzahl aus `settings.launchesLimit` (Vorgabe 5) oder `?limit=`. */
skyRouter.get('/launches', async (req, res) => {
  const s = readSettings();
  if (s.launchesEnabled === false) return res.status(404).json({ error: 'Raketenstarts sind in den Einstellungen abgeschaltet' });
  const wanted = num(req.query.limit ?? s.launchesLimit);
  const limit = Number.isFinite(wanted) && wanted >= 1 && wanted <= 10 ? Math.round(wanted) : 5;
  await proxyToolsGet(res, `/launches?limit=${limit}`, 'Raketenstart-Daten nicht erreichbar');
});
