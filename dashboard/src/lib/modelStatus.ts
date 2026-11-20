import { useSyncExternalStore } from 'react';
import { runningModels } from './ollama';

/**
 * Zustand des Chat-Modells für den Status-Punkt neben der Modellauswahl.
 *
 * - `reachable`/`loadedNames` kommen aus Ollamas `/api/ps` (alle paar Sekunden abgefragt).
 * - `phase` kommt aus dem Chat (`useChat.ts`): `sending` = Anfrage läuft, noch kein Token;
 *   `thinking` = Modell denkt (Denken aktiv, noch keine Antwort-Tokens); `answering` = Antwort streamt.
 */
export type ModelPhase = 'idle' | 'loading' | 'sending' | 'thinking' | 'answering';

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

export function getModelStatus(): ModelStatus {
  return state;
}

/**
 * Prüft frisch, ob das Modell geladen ist, und lädt es nur nach, wenn Ollama erreichbar ist und gerade
 * nichts läuft (kein Senden, kein Laden). Gedacht für einen regelmäßigen Aufruf, solange das Dashboard offen ist.
 */
export async function ensureModelLoaded(url: string, model: string) {
  if (!url || !model) return;
  await refreshModelStatus(url);
  const s = getModelStatus();
  if (s.reachable !== true || s.phase !== 'idle' || s.loadedNames.includes(model)) return;
  await preloadModel(url, model);
}

export function setModelPhase(phase: ModelPhase) {
  if (state.phase !== phase) update({ phase });
}

/**
 * Lädt das Modell vorab in den Speicher: `/api/generate` ohne Prompt lädt laut Ollama-API nur das Modell.
 * So ist es beim ersten Senden schon bereit. Fehler sind unkritisch (der Punkt zeigt dann einfach nicht grün).
 */
export async function preloadModel(url: string, model: string) {
  if (!url || !model) return;
  setModelPhase('loading');
  try {
    await fetch(`${url.replace(/\/+$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, keep_alive: '5m' }),
    });
  } catch {
    /* Ollama nicht erreichbar – der Status-Punkt zeigt das ohnehin */
  } finally {
    setModelPhase('idle');
    await refreshModelStatus(url);
  }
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
  const busy = s.phase === 'loading' || s.phase === 'sending' || s.phase === 'thinking';
  if (busy && !loaded) return { cls: 'warn', title: 'Modell wird geladen' };
  if (s.phase === 'thinking') return { cls: 'think', title: 'Modell denkt' };
  if (loaded || s.phase === 'answering') return { cls: 'ok', title: 'Modell geladen und verfügbar' };
  return { cls: '', title: 'Modell nicht geladen (wird beim nächsten Senden geladen)' };
}
