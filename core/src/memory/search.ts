import type { Memory } from '../types.js';
import { reciprocalRankFusion, type MemoryBackend } from './backend.js';
import { FtsBackend } from './fts.js';
import { VectorBackend } from './vector.js';

/**
 * Gedächtnissuche: Volltext (FTS5/BM25) und, wenn ein Embedding-Modell gewählt ist, zusätzlich
 * Bedeutungssuche. Sind beide aktiv, werden die Ranglisten per Reciprocal Rank Fusion gemischt.
 * Die YAML-Dateien bleiben die einzige Quelle; die Indizes werden beim ersten Aufruf und bei
 * jeder Änderung abgeglichen.
 */
const fts = new FtsBackend();
const vector = new VectorBackend();
const BACKENDS: MemoryBackend[] = [fts, vector];

/** Eintrag nach dem Schreiben in alle Indizes aufnehmen (vom Vektor-Index nur im Hintergrund). */
export function indexMemory(m: Memory): void {
  try {
    fts.store(m);
  } catch (err) {
    console.warn(`Gedächtnis-Index (FTS): ${(err as Error).message}`);
  }
  if (vector.available()) void Promise.resolve(vector.store(m)).catch(() => undefined);
}

export function unindexMemory(id: string): void {
  try {
    fts.delete(id);
    vector.delete(id);
  } catch (err) {
    console.warn(`Gedächtnis-Index entfernen: ${(err as Error).message}`);
  }
}

/**
 * Die besten Erinnerungen zu einer Anfrage, beste zuerst. `all` sind alle vorhandenen Erinnerungen
 * (für den Indexabgleich), `allow` schränkt die Treffer ein (z. B. auf ein Projekt).
 */
export async function searchMemories(query: string, all: Memory[], limit: number, allow?: (m: Memory) => boolean): Promise<Memory[]> {
  const q = query.trim();
  if (!q || !all.length) return [];
  const active = BACKENDS.filter((b) => b.available());
  await Promise.all(active.map((b) => b.sync(all)));
  const lists = await Promise.all(active.map((b) => b.retrieve(q, limit * 4)));
  const ranked = lists.length > 1 ? reciprocalRankFusion(lists) : lists[0] ?? [];
  const byId = new Map(all.map((m) => [m.id, m]));
  const out: Memory[] = [];
  for (const hit of ranked) {
    const m = byId.get(hit.id);
    if (m && (!allow || allow(m))) out.push(m);
    if (out.length >= limit) break;
  }
  return out;
}
