import { db } from '../db.js';
import { ollamaUrl } from '../ollama.js';
import { readSettings } from '../settingsStore.js';
import type { Memory } from '../types.js';
import { memoryHash, type MemoryBackend, type MemoryHit } from './backend.js';

/**
 * Bedeutungssuche über Embeddings. Das Modell kommt aus `settings.embedModel` (ein Embedding-Modell in Ollama,
 * z. B. `nomic-embed-text`); ohne Eintrag ist das Backend aus. Es darf auf einem anderen Ollama laufen als das
 * Chat-Modell: `settings.embedUrl`, leer = die Adresse des Chat-Ollama. Vektoren liegen normiert als Float32-BLOB in
 * `memory_vectors`, die Ähnlichkeit (Skalarprodukt) wird im Speicher gerechnet. Das ist für ein persönliches
 * Gedächtnis mit einigen tausend Einträgen schnell genug und braucht keine native Erweiterung
 * (`sqlite-vec` ließe sich später hinter dieselbe Schnittstelle setzen).
 */

/** Darunter gilt ein Eintrag nicht als Treffer. */
const MIN_SIMILARITY = 0.25;
const BATCH = 16;

const modelName = (): string => {
  const v = readSettings().embedModel;
  return typeof v === 'string' ? v.trim() : '';
};

/** Adresse des Ollama für Embeddings: eigene Einstellung, sonst das Chat-Ollama. */
export const embedBase = (): string => {
  const own = readSettings().embedUrl;
  return (typeof own === 'string' && own.trim() ? own.trim() : ollamaUrl()).replace(/\/+$/, '');
};

export const embedModelName = modelName;

const textOf = (m: Memory): string => `${m.title}\n${m.content}`.slice(0, 2000);

function normalize(v: number[]): Float32Array {
  const f = Float32Array.from(v);
  let sum = 0;
  for (const x of f) sum += x * x;
  const norm = Math.sqrt(sum);
  if (!norm) throw new Error('leerer Vektor');
  for (let i = 0; i < f.length; i++) f[i] /= norm;
  return f;
}

export async function embed(model: string, inputs: string[], timeoutMs: number): Promise<Float32Array[]> {
  const r = await fetch(`${embedBase()}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: inputs }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`Ollama antwortet mit ${r.status}`);
  const data = (await r.json()) as { embeddings?: number[][] };
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== inputs.length) throw new Error('unerwartete Antwort von /api/embed');
  return data.embeddings.map(normalize);
}

const toBlob = (f: Float32Array): Buffer => Buffer.from(f.buffer, f.byteOffset, f.byteLength);
const fromBlob = (b: Buffer): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

const upsert = db.prepare(
  `INSERT INTO memory_vectors (id, model, hash, dim, vec) VALUES (@id, @model, @hash, @dim, @vec)
   ON CONFLICT(id) DO UPDATE SET model = @model, hash = @hash, dim = @dim, vec = @vec`,
);

let lastWarn = 0;
function warn(msg: string): void {
  if (Date.now() - lastWarn < 60_000) return; // nicht bei jeder Anfrage dieselbe Meldung
  lastWarn = Date.now();
  console.warn(`Gedächtnissuche (Embeddings): ${msg}`);
}

export class VectorBackend implements MemoryBackend {
  readonly name = 'vector';
  private cache: { model: string; ids: string[]; vecs: Float32Array[] } | null = null;
  private syncing = false;

  available(): boolean {
    return !!modelName() && !!embedBase();
  }

  async store(m: Memory): Promise<void> {
    const model = modelName();
    if (!model || !embedBase()) return;
    try {
      const [vec] = await embed(model, [textOf(m)], 30_000);
      upsert.run({ id: m.id, model, hash: memoryHash(m), dim: vec.length, vec: toBlob(vec) });
      this.cache = null;
    } catch (err) {
      warn((err as Error).message);
    }
  }

  delete(id: string): void {
    db.prepare('DELETE FROM memory_vectors WHERE id = ?').run(id);
    this.cache = null;
  }

  async retrieve(query: string, limit: number): Promise<MemoryHit[]> {
    const model = modelName();
    if (!model || !embedBase()) return [];
    if (!this.cache || this.cache.model !== model) {
      const rows = db.prepare('SELECT id, vec FROM memory_vectors WHERE model = ?').all(model) as { id: string; vec: Buffer }[];
      this.cache = { model, ids: rows.map((r) => r.id), vecs: rows.map((r) => fromBlob(r.vec)) };
    }
    const { ids, vecs } = this.cache;
    if (!ids.length) return [];
    try {
      const [q] = await embed(model, [query.slice(0, 2000)], 5_000);
      const hits: MemoryHit[] = [];
      for (let i = 0; i < ids.length; i++) {
        const v = vecs[i];
        if (v.length !== q.length) continue;
        let dot = 0;
        for (let j = 0; j < q.length; j++) dot += q[j] * v[j];
        if (dot >= MIN_SIMILARITY) hits.push({ id: ids[i], score: dot });
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    } catch (err) {
      warn((err as Error).message);
      return [];
    }
  }

  /** Fehlende oder veraltete Vektoren im Hintergrund nachziehen; die Suche wartet nicht darauf. */
  sync(all: Memory[]): void {
    const model = modelName();
    if (!model || !embedBase()) return;
    const keep = new Set(all.map((m) => m.id));
    const rows = db.prepare('SELECT id, model, hash FROM memory_vectors').all() as { id: string; model: string; hash: string }[];
    const known = new Map(rows.map((r) => [r.id, r]));
    const orphans = rows.filter((r) => !keep.has(r.id));
    if (orphans.length) {
      db.transaction(() => orphans.forEach((r) => this.delete(r.id)))();
    }
    const todo = all.filter((m) => {
      const r = known.get(m.id);
      return !r || r.model !== model || r.hash !== memoryHash(m);
    });
    if (!todo.length || this.syncing) return;
    this.syncing = true;
    void (async () => {
      try {
        for (let i = 0; i < todo.length; i += BATCH) {
          const batch = todo.slice(i, i + BATCH);
          const vecs = await embed(model, batch.map(textOf), 60_000);
          db.transaction(() =>
            batch.forEach((m, j) => upsert.run({ id: m.id, model, hash: memoryHash(m), dim: vecs[j].length, vec: toBlob(vecs[j]) })),
          )();
          this.cache = null;
        }
      } catch (err) {
        warn((err as Error).message);
      } finally {
        this.syncing = false;
      }
    })();
  }
}
