import type { Router } from 'express';
import { clearOpenAiKey, openAiKey, saveOpenAiKey, type KeyRow } from '../openaiTts.js';
import { secretKeyMissing } from '../secretBox.js';

/** `GET`/`PUT`/`DELETE` für den API-Schlüssel eines OpenAI-kompatiblen Dienstes; der Schlüssel wird nie ausgeliefert. */
export function openAiKeyRoutes(router: Router, path: string, row: KeyRow, currentUrl: () => string): void {
  const state = () => {
    const url = currentUrl();
    return { hasKey: url ? openAiKey(row, url) !== null : false, keyMissing: secretKeyMissing() };
  };
  router.get(path, (_req, res) => res.json(state()));
  router.put(path, (req, res) => {
    const url = currentUrl();
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    if (!url) return res.status(400).json({ error: 'Zuerst eine Adresse speichern' });
    if (!key || /\s/.test(key)) return res.status(400).json({ error: 'Schlüssel fehlt oder enthält Leerzeichen' });
    if (secretKeyMissing()) return res.status(503).json({ error: 'APEX_SECRET_KEY ist nicht gesetzt' });
    saveOpenAiKey(row, url, key);
    res.json(state());
  });
  router.delete(path, (_req, res) => {
    clearOpenAiKey(row);
    res.status(204).end();
  });
}
