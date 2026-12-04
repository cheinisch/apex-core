import { assistantName } from '../settingsStore.js';
import { Router } from 'express';
import { listSessions, tokenFrom } from '../auth.js';
import { clearPush, parseServiceAccount, pushStatus, registerDevice, savePush, sendPush, unregisterDevice } from '../push.js';

/** Push für die Android-App (Firebase Cloud Messaging): Schlüssel verwalten, Geräte anmelden, Test. */
export const pushRouter = Router();

/** Firebase-Gerätetokens sind lange Zeichenketten ohne Leerzeichen. */
function validToken(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 20 && v.length <= 4096 && !/\s/.test(v);
}

/** Stand ohne Schlüssel: `{configured, keyMissing, projectId, clientEmail, devices}`. */
pushRouter.get('/push', (_req, res) => res.json(pushStatus()));

/**
 * `{serviceAccount}` (Inhalt der Schlüsseldatei als Text oder Objekt) → Stand. Google muss den Schlüssel
 * annehmen, erst dann wird er gespeichert. 400 bei ungültiger Eingabe, 503 ohne `APEX_SECRET_KEY`, 502 sonst.
 */
pushRouter.post('/push', async (req, res) => {
  if (pushStatus().keyMissing) return res.status(503).json({ error: 'APEX_SECRET_KEY ist nicht gesetzt (siehe .env). Ohne ihn speichert Apex keine Schlüssel.' });
  const parsed = parseServiceAccount(req.body?.serviceAccount);
  if (typeof parsed === 'string') return res.status(400).json({ error: parsed });
  try {
    await savePush(parsed);
    res.json(pushStatus());
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Testnachricht an alle angemeldeten Geräte (wird nicht in der Meldungsliste gespeichert) → `{sent, failed, skipped, error}`. */
pushRouter.post('/push/test', async (_req, res) => {
  const status = pushStatus();
  if (!status.configured) return res.status(400).json({ error: 'Push ist nicht eingerichtet' });
  if (status.devices === 0) return res.status(400).json({ error: 'Noch kein Gerät angemeldet. In der App anmelden und Benachrichtigungen erlauben.' });
  const r = await sendPush({ title: assistantName(), body: 'Push funktioniert ✓', data: { kind: 'test' } });
  if (r.sent === 0) return res.status(502).json({ error: r.error ?? 'Nicht zugestellt' });
  res.json(r);
});

/** Schlüssel entfernen (die Geräte bleiben angemeldet). */
pushRouter.delete('/push', (_req, res) => {
  clearPush();
  res.status(204).end();
});

/** Die App meldet ihr Firebase-Token an: `{token}` → 204. Das Gerät hängt an der aktuellen Sitzung. */
pushRouter.post('/push/devices', (req, res) => {
  const token = req.body?.token;
  if (!validToken(token)) return res.status(400).json({ error: 'token ungültig' });
  const current = listSessions(tokenFrom(req)).find((s) => s.current);
  registerDevice(token, current?.id ?? null);
  res.status(204).end();
});

/** Gerät abmelden (z. B. beim Abmelden in der App); das Token steht URL-kodiert im Pfad. */
pushRouter.delete('/push/devices/:token', (req, res) => {
  unregisterDevice(req.params.token);
  res.status(204).end();
});
