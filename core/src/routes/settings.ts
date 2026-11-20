import { Router } from 'express';
import { readSettings, writeSettings } from '../settingsStore.js';
import { ensureLoaded } from '../ollamaWatch.js';

export const settingsRouter = Router();

/**
 * Einstellungen des Dashboards (Ollama-Adresse, Modell, Standort, System-Prompt, ...) liegen in SQLite
 * statt im Browser. Der Core speichert/merged nur ein Objekt; die Form gehört dem Dashboard.
 */
settingsRouter.get('/settings', (_req, res) => {
  res.json(readSettings());
});

settingsRouter.patch('/settings', (req, res) => {
  const patch = req.body;
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    return res.status(400).json({ error: 'Body muss ein Objekt sein' });
  }
  const merged = { ...readSettings(), ...patch };
  writeSettings(merged);
  // Modell- oder Adressänderung: gleich prüfen/nachladen, nicht erst beim nächsten Intervall.
  void ensureLoaded();
  res.json(merged);
});
