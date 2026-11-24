import fs from 'node:fs';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { MEMORY_DIR } from './files.js';
import { indexMemory, unindexMemory } from './memory/search.js';
import type { Memory } from './types.js';

/**
 * Speicher der Erinnerungen: eine YAML-Datei je Eintrag unter `data/memory/<ID>.yml`
 * (Ordner über APEX_FILES_DIR, Container: /data/memory). Die Dateien sind die einzige Quelle;
 * der Suchindex in SQLite (memory/) ist nur eine Ableitung davon.
 */

const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;
export const isSafeMemoryId = (id: string): boolean => SAFE_ID.test(id);

const fileOf = (id: string): string => path.join(MEMORY_DIR, `${id}.yml`);

function readFile(file: string): Memory | null {
  try {
    const data = parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') throw new Error('kein Objekt');
    const { id, title, content, tags, source, createdAt, updatedAt, projectId } = data;
    if (typeof id !== 'string' || !isSafeMemoryId(id)) throw new Error('ungültige id');
    if (typeof title !== 'string' || typeof content !== 'string') throw new Error('ungültige Felder');
    return {
      id,
      title,
      content,
      tags: Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [],
      source: typeof source === 'string' ? source : 'manual',
      createdAt: String(createdAt ?? ''),
      updatedAt: String(updatedAt ?? ''),
      projectId: typeof projectId === 'string' && projectId ? projectId : null,
    };
  } catch (err) {
    console.warn(`Erinnerung übersprungen (${path.basename(file)}): ${(err as Error).message}`);
    return null;
  }
}

/** Erinnerungen für einen Chat: die globalen plus die des Projekts (ohne Projekt nur die globalen). */
export function memoriesForContext(projectId: string | null): Memory[] {
  return listMemories().filter((m) => !m.projectId || m.projectId === projectId);
}

/** Alle Erinnerungen, neueste zuerst. */
export function listMemories(): Memory[] {
  if (!fs.existsSync(MEMORY_DIR)) return [];
  return fs
    .readdirSync(MEMORY_DIR)
    .filter((f) => f.endsWith('.yml'))
    .map((f) => readFile(path.join(MEMORY_DIR, f)))
    .filter((m): m is Memory => m !== null)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function getMemory(id: string): Memory | null {
  if (!isSafeMemoryId(id)) return null;
  const file = fileOf(id);
  return fs.existsSync(file) ? readFile(file) : null;
}

/** Schreibt den Eintrag atomar (erst Zwischendatei, dann umbenennen). */
export function writeMemory(m: Memory): void {
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  const file = fileOf(m.id);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(
    tmp,
    stringify(
      { id: m.id, title: m.title, content: m.content, tags: m.tags, source: m.source, createdAt: m.createdAt, updatedAt: m.updatedAt, projectId: m.projectId ?? null },
      { lineWidth: 0 },
    ),
  );
  fs.renameSync(tmp, file);
  indexMemory(m);
}

export function removeMemory(id: string): boolean {
  if (!isSafeMemoryId(id)) return false;
  const file = fileOf(id);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  unindexMemory(id);
  return true;
}
