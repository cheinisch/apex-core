import { db } from '../db.js';
import type { Memory } from '../types.js';
import { memoryHash, type MemoryBackend, type MemoryHit } from './backend.js';

/** Füllwörter, die als Suchbegriff nur Rauschen erzeugen (die Anfrage ist oft ein ganzer Chat-Satz). */
const STOP = new Set(
  ('aber alle allem allen aller alles also auch auf aus bei bin bis bist dass dein deine dem den der des die dies diese diesem diesen dieser dieses doch dort durch ein eine einem einen einer eines einmal er es etwas euch für gegen gibt habe haben hast hat hatte hier hin ich ihr ihre im in ist ja jetzt kann kannst kein keine man mein meine mich mir mit nach nicht noch nur oder ohne sehr sein seine sich sie sind so über um und uns unter vom von vor war was wenn wer wie wir wird wo wollen zu zum zur'
  ).split(' '),
);

/** FTS5-Ausdruck aus freiem Text: jedes Wort als Präfix (fängt deutsche Endungen ab), mit OR verbunden. */
export function ftsQuery(text: string): string | null {
  const words = text.toLocaleLowerCase('de-DE').match(/[\p{L}\p{N}]+/gu) ?? [];
  const tokens = [...new Set(words.filter((w) => w.length >= 2 && !STOP.has(w)))].slice(0, 12);
  return tokens.length ? tokens.map((t) => `"${t}"*`).join(' OR ') : null;
}

const deleteRow = db.prepare('DELETE FROM memory_fts WHERE id = ?');
const insertRow = db.prepare('INSERT INTO memory_fts (id, title, content, tags) VALUES (?, ?, ?, ?)');
const selectHits = db.prepare(
  // bm25-Gewichte je Spalte (id, title, content, tags): Titel zählt am meisten, dann Schlagworte.
  'SELECT id, bm25(memory_fts, 0.0, 5.0, 1.0, 2.0) AS rank FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rank LIMIT ?',
);

/** Volltextsuche mit SQLite FTS5 und BM25-Ranking. Keine zusätzliche Abhängigkeit, immer verfügbar. */
export class FtsBackend implements MemoryBackend {
  readonly name = 'fts';
  private hashes = new Map<string, string>();
  private primed = false;

  available(): boolean {
    return true;
  }

  store(m: Memory): void {
    db.transaction(() => {
      deleteRow.run(m.id);
      insertRow.run(m.id, m.title, m.content, m.tags.join(' '));
    })();
    this.hashes.set(m.id, memoryHash(m));
  }

  delete(id: string): void {
    deleteRow.run(id);
    this.hashes.delete(id);
  }

  retrieve(query: string, limit: number): MemoryHit[] {
    const q = ftsQuery(query);
    if (!q) return [];
    try {
      return (selectHits.all(q, limit) as { id: string; rank: number }[]).map((r) => ({ id: r.id, score: -r.rank }));
    } catch (err) {
      console.warn(`Gedächtnissuche (FTS) fehlgeschlagen: ${(err as Error).message}`);
      return [];
    }
  }

  sync(all: Memory[]): void {
    db.transaction(() => {
      if (!this.primed) {
        // Erster Abgleich nach dem Start: Index komplett neu aufbauen (die Dateien sind die Quelle).
        db.exec('DELETE FROM memory_fts');
        this.hashes.clear();
        this.primed = true;
      }
      const keep = new Set(all.map((m) => m.id));
      for (const id of [...this.hashes.keys()]) if (!keep.has(id)) this.delete(id);
      for (const m of all) if (this.hashes.get(m.id) !== memoryHash(m)) this.store(m);
    })();
  }
}
