import { api } from './api';
import { getSettings } from './settings';

/*
 * Mikrofon und Lautsprecher: eine Äußerung aufnehmen und erkennen, Antworten vorlesen.
 * Mikrofonzugriff gibt es im Browser nur über HTTPS oder auf localhost.
 */

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
}

const w = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {};
const Recognition = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => RecognitionLike) | undefined;
const canRecord = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** Ob mit dem gewählten Dienst in diesem Browser gesprochen werden kann. */
export const listenSupported = (provider = getSettings().sttProvider): boolean =>
  provider === 'browser' ? Boolean(Recognition) : canRecord;

let context: AudioContext | null = null;

/** Muss aus einem Klick heraus aufgerufen werden, sonst bleiben Aufnahmepegel und Wiedergabe stumm (Autoplay-Sperre). */
export function unlockAudio(): AudioContext {
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume();
  return context;
}

const SILENCE_MS = 1300; // Pause, nach der eine Äußerung als beendet gilt
const WAIT_MS = 15000; // so lange wird auf den Anfang gewartet
const MAX_MS = 60000;

/** Nimmt eine Äußerung auf, bis eine Sprechpause folgt oder `signal` sie beendet. `null` = nichts gesagt. */
async function record(signal: AbortSignal): Promise<Blob | null> {
  const ctx = unlockAudio();
  const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const source = ctx.createMediaStreamSource(media);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  source.connect(analyser);
  try {
    if (signal.aborted) return null;
    const recorder = new MediaRecorder(media);
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const samples = new Float32Array(analyser.fftSize);
    let spoken = false;
    let floor = 0.01;
    const started = Date.now();
    let lastVoice = started;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearInterval(timer);
        signal.removeEventListener('abort', finish);
        if (recorder.state !== 'inactive') recorder.stop();
      };
      recorder.onstop = () => resolve();
      recorder.start();
      signal.addEventListener('abort', finish);
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
        floor = Math.min(floor, level);
        const now = Date.now();
        if (level > Math.max(0.02, floor * 3)) {
          spoken = true;
          lastVoice = now;
        }
        if ((spoken && now - lastVoice > SILENCE_MS) || (!spoken && now - started > WAIT_MS) || now - started > MAX_MS) finish();
      }, 50);
    });
    return spoken ? new Blob(parts, { type: recorder.mimeType }) : null;
  } finally {
    source.disconnect();
    media.getTracks().forEach((t) => t.stop());
  }
}

/** Erkennung im Browser (Chrome und Edge schicken das Audio dafür an den Hersteller). */
function recognise(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!Recognition) return reject(new Error('Dieser Browser hat keine Spracherkennung'));
    const r = new Recognition();
    r.lang = 'de-DE';
    r.continuous = false;
    r.interimResults = false;
    let said = '';
    const stop = () => r.stop();
    r.onresult = (e) => {
      said = Array.from(e.results).map((res) => res[0].transcript).join(' ').trim();
    };
    r.onerror = (e) => {
      if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') reject(new Error(`Spracherkennung: ${e.error}`));
    };
    r.onend = () => {
      signal.removeEventListener('abort', stop);
      resolve(said);
    };
    signal.addEventListener('abort', stop);
    r.start();
  });
}

/** Eine Äußerung als Text; leer, wenn nichts gesagt wurde. */
export async function listen(signal: AbortSignal, onRecorded?: () => void): Promise<string> {
  if (getSettings().sttProvider === 'browser') return recognise(signal);
  const audio = await record(signal);
  if (!audio) return '';
  onRecorded?.();
  return (await api.transcribe(audio)).text;
}

/** Antworttext fürs Vorlesen: ohne Code, Karten, Adressen und Markdown-Zeichen. */
function speakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, ' ')
    .replace(/^\s*(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/[*_`~|]|\p{Extended_Pictographic}|\uFE0F/gu, ' ')
    // Aussprache: „21,5 °C“ → „21,5 Grad Celsius“, Dezimalpunkt → Komma (nicht bei Datum oder 1.299)
    .replace(/(?<![\d.])(\d+)\.(\d{1,2})(?!\d|\.\d)/g, '$1,$2')
    .replace(/\s*°\s*C\b/g, ' Grad Celsius')
    .replace(/\s*°\s*F\b/g, ' Grad Fahrenheit')
    .replace(/\s*°/g, ' Grad')
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

/** In Sätze zerlegen (höchstens 900 Zeichen). Nach Zahlen („3. Mai“), Einzelbuchstaben („z. B.“) und gängigen Kürzeln wird nicht getrennt. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])(?<!\d\.)(?<!(?<!\p{L})\p{L}\.)(?<!(?<!\p{L})(?:ca|bzw|Nr|evtl|ggf|inkl|Dr)\.)\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean)
    .flatMap((s) => s.match(/[\s\S]{1,900}/g) ?? []);
}

let speaking: AbortController | null = null;

export function stopSpeaking(): void {
  speaking?.abort();
}

async function synthesize(text: string): Promise<Blob> {
  const s = getSettings();
  const openai = s.ttsProvider === 'openai';
  const voice = openai ? s.openaiTtsVoice : s.voiceboxVoice;
  return (await api.ttsSpeak(s.ttsProvider, text, voice || undefined, openai ? undefined : s.voiceboxLanguage)).audio;
}

/**
 * Vorlesen, während der Text noch entsteht: `update()` bekommt den bisherigen Stand der Antwort, jeder fertige
 * Satz wird sofort gesprochen. `finish()` liefert den Rest nach und löst am Ende oder nach `stopSpeaking()` auf.
 * Ein neuer Sprecher beendet den alten.
 */
export function createSpeaker(onStart?: () => void) {
  const ctx = unlockAudio();
  stopSpeaking();
  const ctrl = new AbortController();
  speaking = ctrl;
  const queue: string[] = [];
  let taken = 0; // so viele Sätze sind schon eingereiht
  let closed = false;
  let first = true;
  let wake = () => {};
  ctrl.signal.addEventListener('abort', () => wake());

  /** `open` Sätze am Ende bleiben liegen, weil sie noch wachsen können. */
  function feed(markdown: string, open = 0) {
    const found = sentences(speakable(markdown));
    const all = found.slice(0, found.length - open);
    if (all.length <= taken) return;
    queue.push(...all.slice(taken));
    taken = all.length;
    wake();
  }

  /** Nächstes Stück: der erste Satz allein, damit die Wiedergabe früh beginnt; danach bis 400 Zeichen gebündelt. */
  async function load(): Promise<AudioBuffer | null> {
    while (!queue.length) {
      if (closed || ctrl.signal.aborted) return null;
      await new Promise<void>((resolve) => (wake = resolve));
    }
    if (ctrl.signal.aborted) return null;
    let part = queue.shift()!;
    while (!first && queue.length && part.length + queue[0].length < 400) part += ` ${queue.shift()}`;
    first = false;
    const blob = await synthesize(part);
    return ctx.decodeAudioData(await blob.arrayBuffer());
  }

  async function play() {
    let next = load();
    for (let i = 0; ; i++) {
      const buffer = await next;
      if (!buffer || ctrl.signal.aborted) return;
      next = load(); // schon während der Wiedergabe erzeugen
      next.catch(() => {}); // Fehler wird beim Abspielen gemeldet
      if (i === 0) onStart?.();
      await new Promise<void>((resolve) => {
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        const stop = () => node.stop();
        ctrl.signal.addEventListener('abort', stop);
        node.onended = () => {
          ctrl.signal.removeEventListener('abort', stop);
          resolve();
        };
        node.start();
      });
    }
  }

  const done = play();
  done.catch(() => {}); // Fehler meldet `finish()`

  return {
    update(markdown: string) {
      // Der letzte Satz gilt erst als fertig, wenn der nächste begonnen hat.
      feed(markdown, 1);
    },
    finish(markdown: string): Promise<void> {
      feed(markdown);
      closed = true;
      wake();
      return done;
    },
  };
}

/** Liest den Text vor; das Ergebnis löst am Ende oder nach `stopSpeaking()` auf. Ein neuer Aufruf beendet den alten. */
export const speak = (markdown: string): Promise<void> => createSpeaker().finish(markdown);
