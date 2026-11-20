import { Router } from 'express';
import { db } from '../db.js';

export const settingsRouter = Router();

/**
 * Einstellungen des Dashboards (Ollama-Adresse, Modell, Standort, System-Prompt, ...) liegen hier
 * als einzige JSON-Zeile in SQLite statt im Browser-localStorage – überleben damit Browserwechsel,
 * ein neues Gerät oder ein geleertes Profil. Der Core kennt die konkreten Felder bewusst nicht: die
 * Form gehört dem Dashboard (`dashboard/src/lib/settings.ts`) und wächst dort, ohne dass hier bei
 * jedem neuen Feld das Schema mitgezogen werden müsste – der Core speichert/merged nur ein Objekt.
 */
interface SettingsRow { id: string; data: string; updated_at: string }

function readSettings(): Record<string, unknown> {
  const row = db.prepare('SELECT data FROM settings WHERE id = ?').get('app') as Pick<SettingsRow, 'data'> | undefined;
  if (!row) return {};
  try {
    return JSON.parse(row.data) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeSettings(data: Record<string, unknown>) {
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('app', @data, @updated_at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @updated_at`,
  ).run({ data: JSON.stringify(data), updated_at: new Date().toISOString() });
}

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
  res.json(merged);
});
