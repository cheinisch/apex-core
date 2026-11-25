import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { getMemory, listMemories, removeMemory, writeMemory } from '../memoryStore.js';
import { embed, embedBase, embedModelName } from '../memory/vector.js';
import { searchMemories } from '../memory/search.js';
import { getProject } from '../projectStore.js';
import type { Memory } from '../types.js';

export const memoriesRouter = Router();

/** Zeile aus der früheren SQLite-Tabelle `memories` (nur noch für den einmaligen Import). */
interface LegacyMemoryRow { id: string; title: string; content: string; tags: string; source: string; created_at: string; updated_at: string }

/**
 * Einmaliger Import: Erinnerungen aus der früheren SQLite-Tabelle in YAML-Dateien übernehmen,
 * danach die Zeile entfernen. Ist eine Datei bereits vorhanden, gilt die Datei.
 */
function importLegacyMemories(): void {
  const rows = db.prepare('SELECT * FROM memories').all() as LegacyMemoryRow[];
  for (const r of rows) {
    if (!getMemory(r.id)) {
      let tags: string[] = [];
      try {
        const parsed = JSON.parse(r.tags);
        tags = Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
      } catch {
        tags = [];
      }
      writeMemory({
        id: r.id,
        title: r.title,
        content: r.content,
        tags,
        source: r.source,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    }
    db.prepare('DELETE FROM memories WHERE id = ?').run(r.id);
  }
  if (rows.length) console.log(`${rows.length} Erinnerung(en) aus der Datenbank nach data/memory übernommen.`);
}

try {
  importLegacyMemories();
} catch (err) {
  console.warn(`Erinnerungs-Import fehlgeschlagen: ${(err as Error).message}`);
}

/**
 * Liste, neueste zuerst. Mit `?q=` zuerst die besten Treffer der Gedächtnissuche (Volltext, mit Embedding-Modell
 * zusätzlich nach Bedeutung), danach Einträge, die den Suchtext nur als Teilstring enthalten.
 */
memoriesRouter.get('/memories', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const all = listMemories();
  if (!q) return res.json(all.slice(0, 200));
  const hits = await searchMemories(q, all, 200);
  const seen = new Set(hits.map((m) => m.id));
  const needle = q.toLocaleLowerCase('de-DE');
  const partial = all.filter(
    (m) => !seen.has(m.id) && (m.title.toLocaleLowerCase('de-DE').includes(needle) || m.content.toLocaleLowerCase('de-DE').includes(needle)),
  );
  res.json([...hits, ...partial].slice(0, 200));
});

/**
 * Embedding-Verbindung prüfen (Modell und Adresse aus den Einstellungen): `{ok, model, dim}`;
 * 400 ohne Modell oder Adresse, 502 wenn der Ollama nicht antwortet oder das Modell fehlt.
 */
memoriesRouter.post('/memories/embedding/test', async (_req, res) => {
  const model = embedModelName();
  if (!model) return res.status(400).json({ error: 'Kein Embedding-Modell gewählt' });
  if (!embedBase()) return res.status(400).json({ error: 'Keine Ollama-Adresse für Embeddings' });
  try {
    const [vec] = await embed(model, ['Test'], 15_000);
    res.json({ ok: true, model, dim: vec.length });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

memoriesRouter.post('/memories', (req, res) => {
  const { title, content, tags, projectId } = req.body ?? {};
  if (typeof title !== 'string' || !title.trim() || typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'title und content sind erforderlich' });
  }
  if (projectId != null && (typeof projectId !== 'string' || !getProject(projectId))) {
    return res.status(400).json({ error: 'Projekt nicht gefunden' });
  }
  const now = new Date().toISOString();
  const memory: Memory = {
    id: randomUUID(),
    title: title.trim(),
    content: content.trim(),
    tags: Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [],
    source: 'manual',
    createdAt: now,
    updatedAt: now,
    projectId: typeof projectId === 'string' ? projectId : null,
  };
  writeMemory(memory);
  res.status(201).json(memory);
});

memoriesRouter.patch('/memories/:id', (req, res) => {
  const existing = getMemory(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Erinnerung nicht gefunden' });

  const { title, content, tags, projectId } = req.body ?? {};
  if (projectId !== undefined && projectId !== null && (typeof projectId !== 'string' || !getProject(projectId))) {
    return res.status(400).json({ error: 'Projekt nicht gefunden' });
  }
  const updated: Memory = {
    ...existing,
    title: typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    content: typeof content === 'string' && content.trim() ? content.trim() : existing.content,
    tags: Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : existing.tags,
    projectId: projectId === undefined ? existing.projectId ?? null : (projectId as string | null),
    updatedAt: new Date().toISOString(),
  };
  writeMemory(updated);
  res.json(updated);
});

memoriesRouter.delete('/memories/:id', (req, res) => {
  if (!removeMemory(req.params.id)) return res.status(404).json({ error: 'Erinnerung nicht gefunden' });
  res.status(204).end();
});
