import { Router } from 'express';
import { readSettings } from '../settingsStore.js';
import { authHeaders, openAiTtsConfig, openAiVoices } from '../openaiTts.js';
import { openAiKeyRoutes } from './openaiKey.js';

export const ttsRouter = Router();

/**
 * Sprachausgabe über Voicebox (Qwen3-TTS, OpenAI-kompatibel). Der Browser spricht Voicebox nie direkt an:
 * der Core holt das Audio, misst die Zeit und reicht beides durch. Adresse und Stimme stehen in den
 * Einstellungen (`voiceboxHost`, `voiceboxPort`, `voiceboxVoice`).
 */

const MAX_TEXT = 1000;
const MAX_RUNS = 20;

/** Sprachen, die Voicebox kennt (Kürzel wie in der Voicebox-API). */
export const TTS_LANGUAGES = [
  'zh', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it', 'he', 'ar',
  'da', 'el', 'fi', 'hi', 'ms', 'nl', 'no', 'pl', 'sv', 'sw', 'tr',
] as const;
const DEFAULT_LANGUAGE = 'de';

export interface TtsRun {
  at: string;
  voice: string;
  language: string;
  chars: number;
  /** Dauer bis das Audio da war (ms) */
  genMs: number;
  /** Länge des Audios (ms), null wenn das Format unbekannt ist */
  audioMs: number | null;
  /** Echtzeitfaktor: Erzeugungszeit / Audiolänge; unter 1 ist schneller als Echtzeit */
  rtf: number | null;
  /** Das Modell war vor der Anfrage nicht geladen (erste Anfrage dauert dann länger) */
  coldStart: boolean;
}

const runs: TtsRun[] = [];

export function voiceboxUrl(): string | undefined {
  const s = readSettings();
  const host = typeof s.voiceboxHost === 'string' ? s.voiceboxHost.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '') : '';
  const port = typeof s.voiceboxPort === 'string' ? s.voiceboxPort.trim() : '';
  if (!host) return undefined;
  return `http://${host}${port ? `:${port}` : ''}`;
}

interface Health {
  status?: string;
  model_loaded?: boolean;
  gpu_available?: boolean;
  gpu_type?: string | null;
  vram_used_mb?: number | null;
  backend_variant?: string | null;
}

interface Profile {
  id: string;
  name: string;
  language?: string;
}

async function vbJson<T>(base: string, path: string, timeoutMs: number): Promise<T> {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Voicebox antwortet mit ${res.status}`);
  return (await res.json()) as T;
}

/** Länge einer WAV-Datei in Millisekunden aus dem Header; `null`, wenn es keine lesbare WAV-Datei ist. */
export function wavDurationMs(buf: Buffer): number | null {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let byteRate = 0;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ' && pos + 20 <= buf.length) byteRate = buf.readUInt32LE(pos + 16);
    if (id === 'data') {
      // Bei gestreamten Dateien steht oft 0 oder 0xFFFFFFFF; dann gilt der Rest der Datei.
      const remaining = buf.length - (pos + 8);
      const bytes = size === 0 || size > remaining ? remaining : size;
      return byteRate > 0 ? Math.round((bytes / byteRate) * 1000) : null;
    }
    pos += 8 + size + (size % 2);
  }
  return null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

type Provider = 'voicebox' | 'openai';

/** Anbieter der Anfrage (die Einstellungsfenster testen ihren eigenen), sonst der aktive aus den Einstellungen. */
function pickProvider(requested: unknown): Provider {
  const raw = requested === 'voicebox' || requested === 'openai' ? requested : readSettings().ttsProvider;
  return raw === 'openai' ? 'openai' : 'voicebox';
}

openAiKeyRoutes(ttsRouter, '/tts/openai/key', 'openaiTts', () => openAiTtsConfig().url);

/** Zustand des Anbieters und die verfügbaren Stimmen; 400 ohne Adresse, 502 wenn nicht erreichbar. */
ttsRouter.get('/tts/status', async (req, res) => {
  if (pickProvider(req.query.provider) === 'openai') {
    const { url } = openAiTtsConfig();
    if (!url) return res.status(400).json({ error: 'Keine Adresse für die OpenAI-kompatible Sprachausgabe hinterlegt' });
    try {
      const profiles = await openAiVoices(url);
      return res.json({ reachable: true, healthy: true, modelLoaded: true, gpu: null, vramMb: null, backend: 'openai', profiles });
    } catch (e) {
      return res.status(502).json({ error: `Sprachausgabe nicht erreichbar: ${(e as Error).message}` });
    }
  }
  const base = voiceboxUrl();
  if (!base) return res.status(400).json({ error: 'Keine Voicebox-Adresse hinterlegt' });
  try {
    const [health, profiles] = await Promise.all([
      vbJson<Health>(base, '/health', 15000),
      vbJson<Profile[]>(base, '/profiles', 15000),
    ]);
    res.json({
      reachable: true,
      healthy: health.status === 'healthy',
      modelLoaded: health.model_loaded === true,
      gpu: health.gpu_available ? (health.gpu_type ?? 'GPU') : null,
      vramMb: typeof health.vram_used_mb === 'number' ? Math.round(health.vram_used_mb) : null,
      backend: health.backend_variant ?? null,
      profiles: profiles.map((p) => ({ id: p.id, name: p.name, language: p.language ?? '' })),
    });
  } catch (e) {
    res.status(502).json({ error: `Voicebox nicht erreichbar: ${(e as Error).message}` });
  }
});

/** Gewählte Sprache: Anfrage, sonst Einstellung, sonst Deutsch; `null` bei unbekanntem Kürzel. */
function pickLanguage(requested: unknown): string | null {
  const saved = readSettings().voiceboxLanguage;
  const raw = typeof requested === 'string' && requested.trim() ? requested : typeof saved === 'string' && saved.trim() ? saved : DEFAULT_LANGUAGE;
  const lang = raw.trim().toLowerCase();
  return (TTS_LANGUAGES as readonly string[]).includes(lang) ? lang : null;
}

/** Aussprache für alle Clients: „21.5 °C“ → „21,5 Grad Celsius“ (Dezimalpunkt → Komma, nicht bei Datum oder 1.299). */
export function spoken(text: string): string {
  return text
    .replace(/(?<![\d.])(\d+)\.(\d{1,2})(?!\d|\.\d)/g, '$1,$2')
    .replace(/\s*(?:[°º˚]\s*C(?:elsius)?|℃)(?![\p{L}])/gu, ' Grad Celsius')
    .replace(/\s*(?:[°º˚]\s*F(?:ahrenheit)?|℉)(?![\p{L}])/gu, ' Grad Fahrenheit')
    .replace(/\bGrad C(?![\p{L}])/gu, 'Grad Celsius')
    .replace(/\s*[°º˚]/g, ' Grad')
    .trim();
}

/**
 * Text sprechen: `{text, voice?, language?}` → Audio (`audio/wav`). Die Messung steht in den Kopfzeilen
 * `X-Tts-Gen-Ms`, `X-Tts-Audio-Ms`, `X-Tts-Rtf`, `X-Tts-Cold` und `X-Tts-Chars`.
 * Mit `stream: true` reicht der Core das Audio durch, während es ankommt (ohne Messwerte in den Kopfzeilen).
 */
ttsRouter.post('/tts/speak', async (req, res) => {
  const provider = pickProvider(req.body?.provider);
  const openai = openAiTtsConfig();
  const base = provider === 'openai' ? openai.url : voiceboxUrl();
  if (!base) return res.status(400).json({ error: 'Keine Adresse für die Sprachausgabe hinterlegt' });
  const label = provider === 'openai' ? 'Sprachausgabe' : 'Voicebox';
  const text = spoken(typeof req.body?.text === 'string' ? req.body.text.trim() : '');
  if (!text) return res.status(400).json({ error: 'Kein Text angegeben' });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `Text zu lang (höchstens ${MAX_TEXT} Zeichen)` });
  const saved = provider === 'openai' ? openai.voice : readSettings().voiceboxVoice;
  const voice =
    (typeof req.body?.voice === 'string' && req.body.voice.trim()) || (typeof saved === 'string' ? saved.trim() : '');
  if (!voice) return res.status(400).json({ error: 'Keine Stimme gewählt' });
  if (provider === 'openai' && !openai.model) return res.status(400).json({ error: 'Kein Modell angegeben' });
  // Die OpenAI-Route kennt keine Sprache; sie ergibt sich aus Text und Stimme.
  const language = provider === 'openai' ? '' : pickLanguage(req.body?.language);
  if (language === null) return res.status(400).json({ error: 'Unbekannte Sprache' });

  // Vorher kurz fragen, ob das Modell geladen ist: Nur so lässt sich ein Kaltstart von einem langsamen Lauf trennen.
  let coldStart = false;
  try {
    if (provider === 'voicebox') coldStart = (await vbJson<Health>(base, '/health', 5000)).model_loaded !== true;
  } catch {
    /* die Anfrage selbst meldet den Fehler */
  }

  const stream = req.body?.stream === true;
  // Hört der Client auf zuzuhören, auch die Erzeugung abbrechen.
  const gone = new AbortController();
  if (stream) res.on('close', () => gone.abort());

  const t0 = performance.now();
  try {
    // `/generate/stream` statt der OpenAI-Route: nur sie nimmt die Sprache an (die andere ignoriert sie stillschweigend).
    const r = await fetch(`${base}${provider === 'openai' ? '/audio/speech' : '/generate/stream'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(provider === 'openai' ? authHeaders(base) : {}) },
      body: JSON.stringify(
        provider === 'openai'
          ? { model: openai.model, input: text, voice, response_format: 'wav' }
          : { profile_id: voice, text, language },
      ),
      signal: AbortSignal.any([AbortSignal.timeout(180000), gone.signal]),
    });
    if (!r.ok) {
      const detail = (await r.text().catch(() => '')).slice(0, 200);
      return res.status(502).json({ error: `${label} antwortet mit ${r.status}${detail ? `: ${detail}` : ''}` });
    }
    let audio: Buffer;
    if (stream) {
      // `X-Accel-Buffering`: ein nginx davor soll nicht erst alles sammeln.
      res.set({ 'Content-Type': r.headers.get('content-type') ?? 'audio/wav', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      const received: Buffer[] = [];
      for await (const chunk of r.body!) {
        received.push(Buffer.from(chunk));
        res.write(chunk);
      }
      audio = Buffer.concat(received);
    } else {
      audio = Buffer.from(await r.arrayBuffer());
    }
    const genMs = Math.round(performance.now() - t0);
    const type = r.headers.get('content-type') ?? 'audio/wav';
    const audioMs = wavDurationMs(audio);
    const rtf = audioMs ? Math.round((genMs / audioMs) * 100) / 100 : null;

    runs.unshift({ at: new Date().toISOString(), voice, language, chars: text.length, genMs, audioMs, rtf, coldStart });
    runs.length = Math.min(runs.length, MAX_RUNS);

    if (stream) return res.end();

    res.set({
      'Content-Type': type,
      'X-Tts-Gen-Ms': String(genMs),
      'X-Tts-Audio-Ms': audioMs === null ? '' : String(audioMs),
      'X-Tts-Rtf': rtf === null ? '' : String(rtf),
      'X-Tts-Cold': coldStart ? '1' : '0',
      'X-Tts-Chars': String(text.length),
      'X-Tts-Language': language,
    });
    res.send(audio);
  } catch (e) {
    // Mitten im Stream bleibt nur, die Verbindung abzubrechen.
    if (res.headersSent) return res.destroy();
    res.status(502).json({ error: `${label} nicht erreichbar: ${(e as Error).message}` });
  }
});

/** Letzte Läufe (nur im Speicher, höchstens 20) und Mittelwerte; Kaltstarts zählen nicht in den Mittelwert. */
ttsRouter.get('/tts/stats', (_req, res) => {
  const warm = runs.filter((r) => !r.coldStart);
  const rtfs = warm.map((r) => r.rtf).filter((v): v is number => v !== null);
  res.json({
    runs,
    average: {
      count: warm.length,
      genMs: avg(warm.map((r) => r.genMs)),
      rtf: avg(rtfs),
      charsPerSecond: avg(warm.map((r) => (r.genMs > 0 ? (r.chars / r.genMs) * 1000 : 0))),
    },
  });
});
