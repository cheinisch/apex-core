import { useSyncExternalStore } from 'react';
import { createSpeaker, listen, stopSpeaking, unlockAudio } from './speech';

/*
 * Gesprächsmodus: zuhören → senden → Antwort vorlesen → wieder zuhören. Der Zustand liegt im Modul,
 * weil die Chat-Seite ihr Eingabefeld beim ersten Beitrag neu aufbaut.
 */

export type VoicePhase = 'off' | 'listening' | 'transcribing' | 'waiting' | 'speaking';

let phase: VoicePhase = 'off';
let error = '';
let session: AbortController | null = null;
const listeners = new Set<() => void>();

function set(next: VoicePhase) {
  phase = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export const useVoicePhase = () => useSyncExternalStore(subscribe, () => phase);
export const useVoiceError = () => useSyncExternalStore(subscribe, () => error);

/** Chat, der Sprache annimmt (das Gespräch-Widget der Übersicht); das große Mikrofon der Leiste spricht mit ihm. */
export type Ask = (text: string, onText?: (answer: string) => void) => Promise<string | null>;
let target: Ask | null = null;

export function setVoiceTarget(ask: Ask | null): void {
  target = ask;
}

/** Großes Mikrofon: Frage einsprechen, die Antwort kommt vorgelesen. `false`, wenn kein Chat zuhört. */
export function toggleVoiceTarget(): boolean {
  if (phase !== 'off') {
    stopVoiceChat();
    return true;
  }
  if (!target) return false;
  void startVoiceChat((text, onText) => (target ? target(text, onText) : Promise.resolve(null)));
  return true;
}

export function stopVoiceChat(): void {
  session?.abort();
  session = null;
  stopSpeaking();
  set('off');
}

/** `ask` sendet eine Nachricht, meldet den wachsenden Text und liefert die fertige Antwort (`null`: keine). Aus einem Klick heraus aufrufen. */
export async function startVoiceChat(ask: Ask): Promise<void> {
  stopVoiceChat();
  unlockAudio();
  const ctrl = new AbortController();
  session = ctrl;
  error = '';
  const current = () => session === ctrl;
  try {
    while (current()) {
      set('listening');
      const said = await listen(ctrl.signal, () => current() && set('transcribing'));
      if (!current()) return;
      if (!said) break; // Stille beendet das Gespräch, das Mikrofon bleibt nicht offen
      set('waiting');
      // Vorlesen beginnt mit dem ersten fertigen Satz, nicht erst mit der ganzen Antwort.
      const speaker = createSpeaker(() => current() && set('speaking'));
      const reply = await ask(said, speaker.update);
      if (!current()) return;
      if (reply === null) break;
      await speaker.finish(reply);
    }
  } catch (e) {
    if (current()) error = (e as Error).message;
  }
  if (current()) stopVoiceChat();
}
