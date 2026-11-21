import { useEffect, useState } from 'react';

/*
 * Spracheingabe (Speech-to-Text) über den Browser: Web Speech API, Sprache Deutsch.
 * Chrome und Edge (auch Android) unterstützen sie; Firefox nicht, dort bleibt der Knopf aus.
 * Chrome schickt die Audiodaten zur Erkennung an Google. Ein Mikrofon braucht eine sichere Verbindung (https).
 */

interface RecognitionResultLike { 0: { transcript: string } ; length: number }
interface RecognitionEventLike { results: ArrayLike<RecognitionResultLike> }
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => RecognitionLike;

const w = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {};
const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as RecognitionCtor | undefined;

export const dictationSupported = Boolean(Ctor);

let active = false;
let rec: RecognitionLike | null = null;
const textListeners = new Set<(text: string) => void>();
const stateListeners = new Set<(on: boolean) => void>();

function setActive(v: boolean) {
  active = v;
  stateListeners.forEach((l) => l(v));
}

/** Diktieren ein- oder ausschalten. Erkannter Text geht an alle Eingabefelder, die zuhören. */
export function toggleDictation(): void {
  if (!Ctor) return;
  if (active) {
    rec?.stop();
    return;
  }
  const r = new Ctor();
  r.lang = 'de-DE';
  r.continuous = false;
  r.interimResults = false;
  r.onresult = (e) => {
    const said = Array.from(e.results).map((res) => res[0].transcript).join(' ').trim();
    if (said) textListeners.forEach((l) => l(said));
  };
  r.onend = () => { rec = null; setActive(false); };
  r.onerror = () => { rec = null; setActive(false); };
  rec = r;
  r.start();
  setActive(true);
}

/** Hängt erkannten Text an das Eingabefeld an. */
export function useDictatedText(setText: (update: (prev: string) => string) => void): void {
  useEffect(() => {
    const listener = (said: string) => setText((prev) => (prev.trim() ? `${prev.trim()} ${said}` : said));
    textListeners.add(listener);
    return () => { textListeners.delete(listener); };
  }, [setText]);
}

/** Ob gerade diktiert wird. */
export function useDictating(): boolean {
  const [on, setOn] = useState(active);
  useEffect(() => {
    stateListeners.add(setOn);
    return () => { stateListeners.delete(setOn); };
  }, []);
  return on;
}
