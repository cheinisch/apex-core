import express, { Router } from 'express';
import { readSettings } from '../settingsStore.js';
import { authHeaders, baseUrl } from '../openaiTts.js';
import { openAiKeyRoutes } from './openaiKey.js';
import { voiceboxUrl } from './tts.js';

export const sttRouter = Router();

/*
 * Spracherkennung für Aufnahmen aus dem Dashboard: Voicebox (`/transcribe`) oder ein OpenAI-kompatibler
 * Dienst (`/audio/transcriptions`). Das Audio wird nur durchgereicht, nie gespeichert.
 */
const sttUrl = () => baseUrl(readSettings().openaiSttUrl);

openAiKeyRoutes(sttRouter, '/stt/openai/key', 'openaiStt', sttUrl);

const EXTENSIONS: Record<string, string> = { webm: 'webm', ogg: 'ogg', mp4: 'm4a', mpeg: 'mp3', wav: 'wav' };

sttRouter.post('/stt/transcribe', express.raw({ type: 'audio/*', limit: '15mb' }), async (req, res) => {
  const s = readSettings();
  const provider = s.sttProvider === 'openai' || s.sttProvider === 'voicebox' ? s.sttProvider : null;
  if (!provider) return res.status(400).json({ error: 'Kein Dienst für die Spracherkennung gewählt' });
  const base = provider === 'openai' ? sttUrl() : voiceboxUrl();
  if (!base) return res.status(400).json({ error: 'Keine Adresse für die Spracherkennung hinterlegt' });
  const model = typeof s.openaiSttModel === 'string' ? s.openaiSttModel.trim() : '';
  if (provider === 'openai' && !model) return res.status(400).json({ error: 'Kein Modell für die Spracherkennung angegeben' });
  const audio = req.body as unknown;
  if (!Buffer.isBuffer(audio) || audio.length === 0) return res.status(400).json({ error: 'Keine Aufnahme erhalten' });

  const mime = (req.headers['content-type'] ?? '').split(';')[0].trim();
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `aufnahme.${EXTENSIONS[mime.split('/')[1]] ?? 'wav'}`);
  form.append('language', 'de');
  if (provider === 'openai') form.append('model', model);

  try {
    const r = await fetch(`${base}${provider === 'openai' ? '/audio/transcriptions' : '/transcribe'}`, {
      method: 'POST',
      headers: provider === 'openai' ? authHeaders(base, 'openaiStt') : {},
      body: form,
      signal: AbortSignal.timeout(120000),
    });
    // Voicebox lädt ein fehlendes Whisper-Modell im Hintergrund und antwortet so lange mit 202.
    if (r.status === 202) return res.status(503).json({ error: 'Voicebox lädt gerade das Erkennungsmodell – gleich noch einmal versuchen' });
    if (!r.ok) return res.status(502).json({ error: `Spracherkennung antwortet mit ${r.status}` });
    const body = (await r.json()) as { text?: unknown };
    res.json({ text: typeof body.text === 'string' ? body.text.trim() : '' });
  } catch (e) {
    res.status(502).json({ error: `Spracherkennung nicht erreichbar: ${(e as Error).message}` });
  }
});
