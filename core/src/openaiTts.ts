import { db } from './db.js';
import { decryptSecret, encryptSecret, secretKeyMissing } from './secretBox.js';
import { readSettings } from './settingsStore.js';

/*
 * OpenAI-kompatible Sprachausgabe (`POST <url>/audio/speech`), z. B. Phonon im Heimnetz oder OpenAI.
 * Adresse, Modell und Stimme stehen in den Einstellungen; der API-Schlüssel liegt verschlüsselt in der Zeile
 * `openaiTts`, ist an die Adresse gebunden (er geht nie an eine andere) und wird nie ausgeliefert.
 */

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export interface OpenAiTtsConfig {
  url: string;
  model: string;
  voice: string;
}

export function openAiTtsConfig(): OpenAiTtsConfig {
  const s = readSettings();
  const url = text(s.openaiTtsUrl).replace(/\/+$/, '').replace(/\/audio\/speech$/, '');
  return {
    url: /^https?:\/\/[^/]/i.test(url) ? url : '',
    model: text(s.openaiTtsModel),
    voice: text(s.openaiTtsVoice),
  };
}

/** Gespeicherter Schlüssel, aber nur für genau die Adresse, für die er eingegeben wurde. */
export function openAiTtsKey(url: string): string | null {
  const row = db.prepare("SELECT data FROM settings WHERE id = 'openaiTts'").get() as { data: string } | undefined;
  if (!row || secretKeyMissing()) return null;
  try {
    const saved = JSON.parse(decryptSecret(row.data)) as { url?: string; key?: string };
    return saved.url === url && saved.key ? saved.key : null;
  } catch {
    return null;
  }
}

export function saveOpenAiTtsKey(url: string, key: string): void {
  const data = encryptSecret(JSON.stringify({ url, key }));
  db.prepare(
    `INSERT INTO settings (id, data, updated_at) VALUES ('openaiTts', @data, @at)
     ON CONFLICT(id) DO UPDATE SET data = @data, updated_at = @at`,
  ).run({ data, at: new Date().toISOString() });
}

export function clearOpenAiTtsKey(): void {
  db.prepare("DELETE FROM settings WHERE id = 'openaiTts'").run();
}

export function authHeaders(url: string): Record<string, string> {
  const key = openAiTtsKey(url);
  return key ? { Authorization: `Bearer ${key}` } : {};
}

interface Voice {
  id: string;
  name: string;
  language: string;
}

/**
 * Stimmen des Servers. `/audio/voices` gehört nicht zum OpenAI-Standard; fehlt die Route, wird nur
 * über `/models` geprüft, ob Server und Schlüssel passen, und die Stimme bleibt freie Eingabe.
 */
export async function openAiVoices(url: string): Promise<Voice[]> {
  const get = (path: string) => fetch(`${url}${path}`, { headers: authHeaders(url), signal: AbortSignal.timeout(15000) });
  const res = await get('/audio/voices');
  if (res.status === 404 || res.status === 405) {
    const models = await get('/models');
    if (!models.ok) throw new Error(`Der Server antwortet mit ${models.status}`);
    return [];
  }
  if (!res.ok) throw new Error(`Der Server antwortet mit ${res.status}`);
  const body = (await res.json()) as { voices?: (string | { id?: string; name?: string })[] };
  return (body.voices ?? []).flatMap((v) => {
    const id = typeof v === 'string' ? v : (v.id ?? v.name);
    return id ? [{ id, name: typeof v === 'string' ? v : (v.name ?? id), language: '' }] : [];
  });
}
