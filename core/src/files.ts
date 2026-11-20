import fs from 'node:fs';
import path from 'node:path';

/**
 * Dateien aus Chats und Projekten, für den Host sichtbar unter `data/`:
 *   chats/<Chat-ID>/<Zeitstempel>-<Nr>.<ext>   lange Codeblöcke (ab 25 Zeilen) aus Antworten
 *   projects/                                  Platz für Projekte (noch ungenutzt)
 *   tasks/<Aufgaben-ID>.yml                    Aufgaben und ihre Abläufe (siehe routes/tasks.ts)
 * Der Wurzelordner kommt aus APEX_FILES_DIR (Container: /data, sonst ./data).
 */
const ROOT = process.env.APEX_FILES_DIR ?? './data';

/** Ordner der Aufgaben-Dateien (YAML, eine Datei je Aufgabe). */
export const TASKS_DIR = path.join(ROOT, 'tasks'); // Dateien schreibt der Python-Dienst tools/ (APEX_TASKS_DIR)

/** Ordner der Projekt-Beschreibungen (YAML, eine Datei je Projekt; Verwaltung in SQLite, siehe projectStore.ts). */
export const PROJECTS_DIR = path.join(ROOT, 'projects');

/** Ordner der Erinnerungen (YAML, eine Datei je Eintrag). */
export const MEMORY_DIR = path.join(ROOT, 'memory');

/** Wissen über den Nutzer als Markdown-Datei (von der Einstellungsseite bearbeitet). */
export const PROFILE_FILE = path.join(ROOT, 'profile.md');

/** Ab dieser Zeilenzahl wird ein Codeblock als Datei gespeichert (wie im Chat als Karte gezeigt). */
export const LONG_CODE_LINES = 25;

const EXT: Record<string, string> = {
  javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx',
  python: 'py', py: 'py', html: 'html', css: 'css', php: 'php', json: 'json',
  bash: 'sh', sh: 'sh', shell: 'sh', sql: 'sql', java: 'java', c: 'c', cpp: 'cpp',
  go: 'go', rust: 'rs', yaml: 'yml', yml: 'yml', markdown: 'md', md: 'md', xml: 'xml', text: 'txt',
};

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Legt die Grundordner an, falls sie fehlen. */
export function ensureFileDirs(): void {
  fs.mkdirSync(path.join(ROOT, 'chats'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'projects'), { recursive: true });
  fs.mkdirSync(TASKS_DIR, { recursive: true });
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
}

/**
 * Speichert lange Codeblöcke eines Antworttextes im Ordner des Chats.
 * Gibt die Pfade relativ zu `data/` zurück, z. B. `chats/<id>/<datei>`.
 */
export function saveLongCode(convId: string, text: string): string[] {
  if (!SAFE_ID.test(convId)) return [];
  const dir = path.join(ROOT, 'chats', convId);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const saved: string[] = [];

  [...text.matchAll(/```([\w+#.-]*)\n([\s\S]*?)```/g)].forEach((m, idx) => {
    const body = m[2];
    if (body.replace(/\n$/, '').split('\n').length < LONG_CODE_LINES) return;
    const lang = (m[1] || '').toLowerCase();
    const ext = EXT[lang] ?? (lang.replace(/[^a-z0-9]/g, '') || 'txt');
    fs.mkdirSync(dir, { recursive: true });
    const name = `${stamp}-${idx + 1}.${ext}`;
    fs.writeFileSync(path.join(dir, name), body);
    saved.push(`chats/${convId}/${name}`);
  });
  return saved;
}
