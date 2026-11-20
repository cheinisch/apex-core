import { useSyncExternalStore } from 'react';
import { runningModels } from './ollama';

/**
 * Zustand des Chat-Modells für den Status-Punkt neben der Modellauswahl.
 *
 * - `reachable`/`loadedNames` kommen aus Ollamas `/api/ps` (alle paar Sekunden abgefragt).
 * - `phase` kommt aus dem Chat (`useChat.ts`): `sending` = Anfrage läuft, noch kein Token;
 *   `thinking` = Modell denkt (Denken aktiv, noch keine Antwort-Tokens); `answering` = Antwort streamt.
 */
export type ModelPhase = 'idle' | 'sending' | 'thinking' | 'answering';

export interface ModelStatus {
  reachable: boolean | null;
  loadedNames: string[];
  phase: ModelPhase;
}

let state: ModelStatus = { reachable: null, loadedNames: [], phase: 'idle' };
const listeners = new Set<() => void>();

function update(patch: Partial<ModelStatus>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function setModelPhase(phase: ModelPhase) {
  if (state.phase !== phase) update({ phase });
}

/** Fragt Ollama nach erreichbar und geladenen Modellen; ohne Adresse wird nichts abgefragt. */
export async function refreshModelStatus(url: string) {
  if (!url) {
    update({ reachable: null, loadedNames: [] });
    return;
  }
  const r = await runningModels(url);
  update({ reachable: r.reachable, loadedNames: r.names });
}

export function useModelStatus(): ModelStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/**
 * Farbe und Tooltip des Punktes:
 * - rot: Ollama nicht erreichbar
 * - orange: Anfrage läuft, Modell ist noch nicht geladen
 * - lila: Modell denkt
 * - grün: Modell geladen und verfügbar (bzw. gerade am Antworten)
 * - grau: Modell nicht geladen, wird beim nächsten Senden geladen
 */
export function modelDot(s: ModelStatus, model: string, url: string): { cls: string; title: string } {
  if (!url) return { cls: '', title: 'Ollama nicht konfiguriert' };
  if (s.reachable === false) return { cls: 'err', title: 'Ollama nicht erreichbar' };
  if (s.reachable === null) return { cls: '', title: 'Prüfe Ollama …' };

  const loaded = s.loadedNames.includes(model);
  const busy = s.phase === 'sending' || s.phase === 'thinking';
  if (busy && !loaded) return { cls: 'warn', title: 'Modell wird geladen' };
  if (s.phase === 'thinking') return { cls: 'think', title: 'Modell denkt' };
  if (loaded || s.phase === 'answering') return { cls: 'ok', title: 'Modell geladen und verfügbar' };
  return { cls: '', title: 'Modell nicht geladen (wird beim nächsten Senden geladen)' };
}
