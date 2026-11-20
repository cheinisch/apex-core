import { askModel } from './profileAssistant.js';
import { MAX_PROFILE } from './profileStore.js';

/*
 * Geführter Modus für „Wissen über mich“: Der Core stellt feste Fragen aus dieser Liste, nacheinander.
 * Antworten werden vom Modell in die Markdown-Datei eingearbeitet. Gespeichert wird nichts hier –
 * der Nutzer übernimmt die Fassung selbst mit „Speichern“. Der Zustand (Schritt, Entwurf) liegt beim Dashboard.
 */

export interface InterviewTopic {
  id: string;
  title: string;
  question: string;
}

/** Feste Reihenfolge; bewusst ohne Gesundheit, Finanzen, Religion, Politik und ähnliche Kategorien. */
export const TOPICS: InterviewTopic[] = [
  { id: 'wohnort', title: 'Wohnort', question: 'Wo wohnst du, und seit wann ungefähr?' },
  { id: 'arbeit', title: 'Arbeit und Projekte', question: 'Was machst du beruflich, und woran arbeitest du gerade?' },
  { id: 'interessen', title: 'Interessen', question: 'Womit beschäftigst du dich in deiner Freizeit?' },
  { id: 'alltag', title: 'Alltag und Erreichbarkeit', question: 'Gibt es Zeiten, zu denen du nicht gestört werden möchtest, oder feste Termine, die ich kennen sollte?' },
  { id: 'stil', title: 'Umgang mit mir', question: 'Wie soll ich mit dir reden, zum Beispiel kurz oder ausführlich, und was soll ich vermeiden?' },
];

export interface InterviewStep {
  /** Index der Frage, die als Nächstes gestellt wird (bei `done` die Anzahl der Fragen). */
  step: number;
  total: number;
  title: string | null;
  question: string | null;
  /** Neue Fassung der Datei nach der letzten Antwort, oder null, wenn nichts eingearbeitet wurde. */
  content: string | null;
  done: boolean;
}

function stepAt(i: number, content: string | null): InterviewStep {
  const total = TOPICS.length;
  if (i >= total) return { step: total, total, title: null, question: null, content, done: true };
  return { step: i, total, title: TOPICS[i].title, question: TOPICS[i].question, content, done: false };
}

export function startInterview(): InterviewStep {
  return stepAt(0, null);
}

const RULES = [
  'Du pflegst die Datei „Wissen über mich“. Du nimmst die Antwort des Nutzers zu genau einem Thema in die Datei auf.',
  'Übernimm nur, was der Nutzer ausdrücklich sagt. Erfinde nichts und ergänze keine Vermutungen.',
  'Nimm NICHT auf: Gesundheit, Medikamente, Religion, politische Ansichten, sexuelle Orientierung, Herkunft oder Ethnie, Finanzstand, Ausweis-, Konto- oder Kartennummern, Passwörter, Tokens, Zugangsdaten und Angaben über andere Personen.',
  'Bestehende Abschnitte bleiben unverändert. Füge für das Thema einen Abschnitt „## <Thema>“ mit kurzen Stichpunkten hinzu oder ersetze nur diesen Abschnitt.',
  'Die Datei ist Markdown, kurz und sachlich.',
  'Antworte ausschließlich mit JSON im Format {"content": "vollständige neue Fassung der Datei"}.',
].join('\n');

/** Antwort des Nutzers zum Schritt `step` einarbeiten; ohne Antwort (übersprungen) bleibt der Entwurf unverändert. */
export async function answerInterview(step: number, answer: string | null, draft: string): Promise<InterviewStep> {
  const topic = TOPICS[step];
  if (!topic) throw new Error('Ungültiger Schritt');
  let content: string | null = null;
  if (answer && answer.trim()) {
    const system = [RULES, `Thema: ${topic.title}`].join('\n\n');
    const user = [
      `Aktuelle Datei:\n${draft.trim() ? draft : '(noch leer)'}`,
      `Frage: ${topic.question}`,
      `Antwort des Nutzers: ${answer.trim()}`,
    ].join('\n\n');
    const raw = await askModel(system, [{ role: 'user', content: user }]);
    content = parseContent(raw);
  }
  return stepAt(step + 1, content);
}

function parseContent(raw: string): string {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error('Die Antwort des Modells war kein lesbares JSON.');
  }
  if (typeof data.content !== 'string' || !data.content.trim()) throw new Error('Das Modell hat keine Fassung geliefert.');
  if (data.content.length > MAX_PROFILE) throw new Error('Die neue Fassung ist zu lang.');
  return data.content;
}
