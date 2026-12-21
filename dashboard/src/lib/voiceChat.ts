import { useSyncExternalStore } from 'react';
import { listen, speak, stopSpeaking, unlockAudio } from './speech';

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
type Ask = (text: string) => Promise<string | null>;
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
  void startVoiceChat((text) => (target ? target(text) : Promise.resolve(null)));
  return true;
}

export function stopVoiceChat(): void {
  session?.abort();
  session = null;
  stopSpeaking();
  set('off');
}

/** `ask` sendet eine Nachricht und liefert die fertige Antwort (`null`: keine). Aus einem Klick heraus aufrufen. */
export async function startVoiceChat(ask: (text: string) => Promise<string | null>): Promise<void> {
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
      const reply = await ask(said);
      if (!current()) return;
      if (reply === null) break;
      set('speaking');
      await speak(reply);
    }
  } catch (e) {
    if (current()) error = (e as Error).message;
  }
  if (current()) stopVoiceChat();
}
