import fs from 'node:fs';
import path from 'node:path';
import { PROFILE_FILE } from './files.js';

/**
 * „Wissen über mich“: eine Markdown-Datei (`data/profile.md`), die der Nutzer selbst pflegt.
 * Existiert sie nicht, ist das Wissen leer. Speichern eines leeren Textes löscht die Datei.
 */

export const MAX_PROFILE = 20_000;

export interface ProfileDoc {
  exists: boolean;
  content: string;
  updatedAt: string | null;
}

export function readProfile(): ProfileDoc {
  if (!fs.existsSync(PROFILE_FILE)) return { exists: false, content: '', updatedAt: null };
  return {
    exists: true,
    content: fs.readFileSync(PROFILE_FILE, 'utf8'),
    updatedAt: fs.statSync(PROFILE_FILE).mtime.toISOString(),
  };
}

/** Schreibt die Datei atomar; leerer Text entfernt sie. */
export function writeProfile(content: string): ProfileDoc {
  if (!content.trim()) {
    if (fs.existsSync(PROFILE_FILE)) fs.unlinkSync(PROFILE_FILE);
    return readProfile();
  }
  fs.mkdirSync(path.dirname(PROFILE_FILE), { recursive: true });
  const tmp = `${PROFILE_FILE}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, PROFILE_FILE);
  return readProfile();
}
