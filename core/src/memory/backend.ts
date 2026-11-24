import { createHash } from 'node:crypto';
import type { Memory } from '../types.js';

/**
 * Austauschbare Such-Backends für Erinnerungen. Die Wahrheit bleiben die YAML-Dateien
 * (`memoryStore.ts`); jedes Backend hält nur einen Index, der sich daraus neu aufbauen lässt.
 * Chat und Routen sprechen nie ein Backend direkt an, sondern `searchMemories()` in `search.ts`.
 */

export interface MemoryHit {
  id: string;
  /** Größer = besser; nur innerhalb eines Backends vergleichbar. */
  score: number;
}

export interface MemoryBackend {
  readonly name: string;
  /** Ob das Backend gerade nutzbar ist (z. B. ist ein Embedding-Modell gewählt). */
  available(): boolean;
  /** Eintrag in den Index aufnehmen oder ersetzen. */
  store(m: Memory): void | Promise<void>;
  /** Treffer zu einer Anfrage, beste zuerst. */
  retrieve(query: string, limit: number): MemoryHit[] | Promise<MemoryHit[]>;
  /** Eintrag aus dem Index entfernen. */
  delete(id: string): void | Promise<void>;
  /** Index mit den Erinnerungen abgleichen (fehlende ergänzen, geänderte ersetzen, verwaiste entfernen). */
  sync(all: Memory[]): void | Promise<void>;
}

/** Fingerabdruck der durchsuchbaren Felder; erkennt Änderungen auch, wenn jemand die YAML-Datei von Hand ändert. */
export const memoryHash = (m: Memory): string =>
  createHash('sha1').update(`${m.title}\u0000${m.content}\u0000${m.tags.join(',')}`).digest('hex');

/**
 * Reciprocal Rank Fusion: mischt mehrere Ranglisten zu einer. Ein Eintrag bekommt je Liste
 * `gewicht / (k + Rang)` (Rang ab 1) und die Summe über alle Listen. Es zählt nur die Reihenfolge,
 * nicht der Wert der Einzelbewertungen – deshalb lassen sich BM25 und Kosinus-Ähnlichkeit direkt mischen.
 */
export function reciprocalRankFusion(lists: MemoryHit[][], opts: { k?: number; weights?: number[] } = {}): MemoryHit[] {
  const k = opts.k ?? 60;
  const scores = new Map<string, number>();
  lists.forEach((list, i) => {
    const w = opts.weights?.[i] ?? 1;
    list.forEach((hit, rank) => scores.set(hit.id, (scores.get(hit.id) ?? 0) + w / (k + rank + 1)));
  });
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}
