import { useEffect, useState } from 'react';
import { listen, listenSupported, unlockAudio } from './speech';

/*
 * Diktieren: eine Äußerung erkennen und in das Eingabefeld schreiben. Welcher Dienst erkennt,
 * steht in den Einstellungen (siehe speech.ts).
 */

export const dictationSupported = (): boolean => listenSupported();

let session: AbortController | null = null;
const textListeners = new Set<(text: string) => void>();
const stateListeners = new Set<(on: boolean) => void>();

const emit = () => stateListeners.forEach((l) => l(session !== null));

/** Diktieren ein- oder ausschalten. Erkannter Text geht an alle Eingabefelder, die zuhören. */
export function toggleDictation(): void {
  if (session) return session.abort(); // beendet die Aufnahme, das Gesagte wird noch erkannt
  if (!listenSupported()) return;
  unlockAudio();
  session = new AbortController();
  emit();
  void listen(session.signal)
    .then((said) => {
      if (said) textListeners.forEach((l) => l(said));
    })
    .catch((e: Error) => alert(e.message))
    .finally(() => {
      session = null;
      emit();
    });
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
  const [on, setOn] = useState(session !== null);
  useEffect(() => {
    stateListeners.add(setOn);
    return () => { stateListeners.delete(setOn); };
  }, []);
  return on;
}
