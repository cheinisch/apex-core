import { Router } from 'express';
import { assistantName, readSettings, writeSettings } from '../settingsStore.js';
import { ensureLoaded } from '../ollamaWatch.js';

export const settingsRouter = Router();

/**
 * Einstellungen des Dashboards (Ollama-Adresse, Modell, Standort, System-Prompt, ...) liegen in SQLite
 * statt im Browser. Der Core speichert/merged nur ein Objekt; die Form gehört dem Dashboard.
 */
settingsRouter.get('/settings', (_req, res) => {
  res.json(readSettings());
});

/** Wirksamer Name des Assistenten (nie leer), für Clients wie die Android-App. */
settingsRouter.get('/assistant', (_req, res) => {
  res.json({ name: assistantName() });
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
