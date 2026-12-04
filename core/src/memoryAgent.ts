import { randomUUID } from 'node:crypto';
import { agentModel, beginRun } from './agentStatus.js';
import { listMemories, writeMemory } from './memoryStore.js';
import { ollamaUrl, NUM_CTX } from './ollama.js';
import { readSettings } from './settingsStore.js';
import type { Memory } from './types.js';

/*
 * Gedächtnis-Agent: prüft nach jeder fertigen Chat-Antwort, ob der Nutzer etwas Dauerhaftes und
 * Wichtiges gesagt hat (Vorlieben, Pläne, Entscheidungen, Projekte, ausdrückliche „merk dir“-Wünsche).
 * Nur dann entsteht eine Erinnerung (source: "auto"). Läuft im Hintergrund, blockiert den Chat nicht.
 */

const MIN_IMPORTANCE = 4;
const MAX_TITLE = 80;
const MAX_CONTENT = 600;
const MAX_TEXT = 4000;

const SYSTEM = [
  'Du bist der Gedächtnis-Agent von Apex. Du prüfst einen Gesprächsausschnitt und entscheidest, ob daraus eine dauerhafte Erinnerung entstehen soll.',
  'Speichere nur, was der NUTZER selbst gesagt hat und was auch in Wochen noch gilt: Vorlieben, Gewohnheiten, Projekte, Pläne, Entscheidungen, Rollen, Orte für den Alltag, ausdrückliche Wünsche wie „merk dir …“.',
  'Speichere NICHT: Smalltalk, einmalige Fragen, Wetter, Kurse, Nachrichten, Recherche-Ergebnisse, Antworten des Assistenten, Vermutungen, Zusammenfassungen des Assistenten.',
  'Speichere NIE: Gesundheit, Diagnosen, Medikamente, Religion, politische Ansichten, sexuelle Orientierung, Herkunft oder Ethnie, Finanzstand (Kontostände, Schulden, Gehälter), Ausweis-, Konto- oder Kartennummern, Passwörter, Tokens, Zugangsdaten, Informationen über andere Personen, die diese nicht selbst preisgegeben haben.',
  'Bereits vorhandene Erinnerungen stehen in der Nachricht. Ist etwas dort schon sinngemäß enthalten, speichere es nicht erneut.',
  'Antworte ausschließlich mit JSON im Format {"save": boolean, "importance": 1-5, "title": "kurzer Titel", "content": "ein bis zwei Sätze in der dritten Person über den Nutzer", "tags": ["max. 4 Schlagworte"]}.',
  'importance: 5 = ausdrücklicher Merkwunsch oder wichtige Entscheidung, 4 = dauerhafte Vorliebe oder Projekt, 1–3 = eher unwichtig. Bei Unsicherheit save: false.',
].join('\n');

/**
 * Zweite Sperre neben dem Prompt: Zugangsdaten sowie Gesundheits-, Finanz-, Religions- und
 * Politikbezug werden nie gespeichert, auch wenn das Modell sie vorschlägt.
 */
const SENSITIVE = new RegExp(
  [
    'passwort|password|passwd|token|api[-_ ]?key|secret|zugangsdaten|\\bpin\\b',
    'iban|kreditkarte|kontonummer|kontostand|schulden|gehalt|steuernummer|ausweis|sozialversicherung',
    'gesundheit|gesund|krank|diagnos|medikament|tablette|blutdruck|allergie|arzt|therap|depress|schwanger|psych',
    'religion|kirche|moschee|synagoge|glaube|politisch|partei|wähl|homosexuell|schwul|lesbisch|bisexuell|transgender|sexuell|herkunft|ethnie',
  ].join('|'),
  'i',
);

interface Verdict {
  save: boolean;
  importance: number;
  title: string;
  content: string;
  tags: string[];
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function parseVerdict(raw: string): Verdict | null {
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    if (typeof d !== 'object' || d === null) return null;
    return {
      save: d.save === true,
      importance: typeof d.importance === 'number' ? d.importance : 0,
      title: typeof d.title === 'string' ? d.title.trim() : '',
      content: typeof d.content === 'string' ? d.content.trim() : '',
      tags: Array.isArray(d.tags) ? d.tags.filter((t): t is string => typeof t === 'string').slice(0, 4) : [],
    };
  } catch {
    return null;
  }
}

async function askModel(base: string, model: string, user: string): Promise<string> {
  const r = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      options: { num_ctx: NUM_CTX },
      think: false,
      format: 'json',
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) throw new Error(`Ollama-Fehler ${r.status}`);
  const data = (await r.json()) as { message?: { content?: string } };
  return data.message?.content ?? '';
}

/** Prüft einen abgeschlossenen Austausch und speichert ggf. eine Erinnerung. */
export async function reviewExchange(userText: string, answerText: string, projectId: string | null = null): Promise<Memory | null> {
  const done = beginRun('memory', 'Prüft Gespräch auf Wichtiges');
  try {
    const existing = listMemories();
    if (userText.trim().length < 10) {
      done();
      return null;
    }
    const known = existing.slice(0, 100).map((m) => `- ${m.title}: ${m.content}`).join('\n') || '(keine)';
    const prompt = [
      `Vorhandene Erinnerungen:\n${known}`,
      `Nachricht des Nutzers:\n${clip(userText, MAX_TEXT)}`,
      `Antwort des Assistenten (nur zum Verständnis, nicht speichern):\n${clip(answerText, MAX_TEXT)}`,
    ].join('\n\n');

    const model = agentModel('memory');
    const verdict = parseVerdict(await askModel(ollamaUrl(), model, prompt));
    if (!verdict || !verdict.save || verdict.importance < MIN_IMPORTANCE) {
      done();
      return null;
    }
    const title = clip(verdict.title, MAX_TITLE);
    const content = clip(verdict.content, MAX_CONTENT);
    if (!title || !content || SENSITIVE.test(`${title} ${content} ${verdict.tags.join(' ')}`)) {
      done();
      return null;
    }
    const lower = title.toLocaleLowerCase('de-DE');
    if (existing.some((m) => m.title.toLocaleLowerCase('de-DE') === lower || m.content === content)) {
      done();
      return null;
    }

    const now = new Date().toISOString();
    const memory: Memory = {
      id: randomUUID(),
      title,
      content,
      tags: verdict.tags.map((t) => t.toLocaleLowerCase('de-DE')),
      source: 'auto',
      createdAt: now,
      updatedAt: now,
      projectId,
    };
    writeMemory(memory);
    done();
    return memory;
  } catch (err) {
    done(String(err));
    return null;
  }
}

/** Ist die automatische Prüfung in den Einstellungen eingeschaltet? (Vorgabe: ja) */
export const autoMemoryEnabled = (): boolean => readSettings().autoMemory !== false;
