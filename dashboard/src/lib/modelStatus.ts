import { useSyncExternalStore } from 'react';
import { api } from './api';
import type { OllamaState } from './ollama';

/**
 * Zustand des Chat-Modells für den Status-Punkt neben der Modellauswahl.
 * Quelle ist der Core (`GET /ollama/status`): Ollama wird dort geprüft, dort geladen und dort gehalten.
 * Die Phase kommt zusätzlich live aus dem Chat-Stream, damit der Punkt sofort reagiert.
 */
let state: OllamaState = {
  configured: false,
  reachable: null,
  model: '',
  available: [],
  loaded: [],
  loading: false,
  phase: 'idle',
};
const listeners = new Set<() => void>();

function update(patch: Partial<OllamaState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** Holt den Status vom Core. Ist der Core nicht erreichbar, gilt Ollama als nicht erreichbar. */
export async function refreshModelStatus() {
  const s = await api.ollamaStatus();
  update(s ?? { reachable: false, loaded: [], loading: false });
}

/** Phase aus dem Chat-Stream übernehmen (sofortige Anzeige, bis der nächste Status-Abruf kommt). */
export function setModelPhase(phase: OllamaState['phase']) {
  if (state.phase !== phase) update({ phase });
}

export function useModelStatus(): OllamaState {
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
 * - orange: Modell wird geladen bzw. eine Anfrage läuft, das Modell ist aber noch nicht geladen
 * - lila: Modell denkt
 * - grün: Modell geladen und verfügbar (bzw. gerade am Antworten)
 * - grau: Modell nicht geladen, wird beim nächsten Senden bzw. vom Core geladen
 */
export function modelDot(s: OllamaState, model: string): { cls: string; title: string } {
  if (!s.configured) return { cls: '', title: 'Ollama nicht konfiguriert' };
  if (s.reachable === false) return { cls: 'err', title: 'Ollama nicht erreichbar' };
  if (s.reachable === null) return { cls: '', title: 'Prüfe Ollama …' };

  const loaded = s.loaded.includes(model);
  const busy = s.phase !== 'idle';
  if ((s.loading || busy) && !loaded) return { cls: 'warn', title: 'Modell wird geladen' };
  if (s.phase === 'thinking' || s.phase === 'sending') return { cls: 'think', title: 'Modell denkt' };
  if (loaded || s.phase === 'answering' || s.phase === 'tools') return { cls: 'ok', title: 'Modell geladen und verfügbar' };
  return { cls: '', title: 'Modell nicht geladen (wird vom Core geladen)' };
}
