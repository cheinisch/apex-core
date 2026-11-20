import { askModel } from './profileAssistant.js';
import { MAX_PROFILE } from './profileStore.js';

/*
 * Geführter Modus für „Wissen über mich“.
 * Zuerst feste Grundfragen (Name, Geburtsdatum, …), danach schlägt das Modell bis zu MAX_DYNAMIC weitere
 * Fragen vor, passend zur bisherigen Datei. Antworten werden vom Modell in die Datei eingearbeitet.
 * Gespeichert wird hier nichts. Schritt, gestellte Fragen und Entwurf liegen beim Dashboard und
 * werden bei jeder Anfrage mitgeschickt.
 */

export interface InterviewTopic {
  title: string;
  question: string;
}

/** Feste Grundfragen in fester Reihenfolge. */
export const TOPICS: InterviewTopic[] = [
  { title: 'Name und Anrede', question: 'Wie heißt du, hast du einen Spitznamen, und soll ich dich duzen oder siezen?' },
  { title: 'Geburtsdatum', question: 'Wann hast du Geburtstag? Tag und Monat genügen, das Jahr nur, wenn du magst.' },
  { title: 'Wohnort', question: 'Wo wohnst du, und seit wann ungefähr?' },
  { title: 'Arbeit und Projekte', question: 'Was machst du beruflich, und woran arbeitest du gerade?' },
  { title: 'Hobbys', question: 'Welche Hobbys hast du, und wie viel Zeit nehmen sie dir ungefähr?' },
  { title: 'Interessen', question: 'Welche Themen interessieren dich, wenn du nicht arbeitest, zum Beispiel beim Lesen, Schauen oder Ausprobieren?' },
  { title: 'Vorlieben', question: 'Was machst du in deiner Freizeit am liebsten, und was gar nicht?' },
  { title: 'Alltag und Erreichbarkeit', question: 'Gibt es Zeiten, zu denen du nicht gestört werden möchtest, oder feste Termine, die ich kennen sollte?' },
  { title: 'Umgang mit mir', question: 'Wie soll ich mit dir reden, zum Beispiel kurz oder ausführlich, und was soll ich vermeiden?' },
];

/** Höchstzahl der vom Modell vorgeschlagenen Zusatzfragen. */
export const MAX_DYNAMIC = 10;

export interface InterviewStep {
  /** Schritt-Nummer dieser Frage (ab 0). */
  step: number;
  title: string | null;
  question: string | null;
  /** Neue Fassung nach der letzten Antwort, oder null, wenn nichts eingearbeitet wurde. */
  content: string | null;
  done: boolean;
}

export interface InterviewInput {
  step: number;
  title: string;
  question: string;
  /** Antwort des Nutzers; null = übersprungen. */
  answer: string | null;
  /** Aktuelle Fassung der Datei im Editor. */
  draft: string;
  /** Alle bisher gestellten Fragen (gegen Wiederholungen). */
  asked: string[];
}

export function startInterview(): InterviewStep {
  return { step: 0, title: TOPICS[0].title, question: TOPICS[0].question, content: null, done: false };
}

const RULES_MERGE = [
  'Du pflegst die Datei „Wissen über mich“. Du nimmst die Antwort des Nutzers zu genau einem Thema in die Datei auf.',
  'Übernimm nur, was der Nutzer ausdrücklich sagt. Erfinde nichts und ergänze keine Vermutungen.',
  'Nimm NICHT auf: Gesundheit, Medikamente, Religion, politische Ansichten, sexuelle Orientierung, Herkunft oder Ethnie, Finanzstand, Ausweis-, Konto- oder Kartennummern, Passwörter, Tokens, Zugangsdaten und Angaben über andere Personen.',
  'Bestehende Abschnitte bleiben unverändert. Füge für das Thema einen Abschnitt „## <Thema>“ mit kurzen Stichpunkten hinzu oder ersetze nur diesen Abschnitt.',
  'Die Datei ist Markdown, kurz und sachlich.',
  'Antworte ausschließlich mit JSON im Format {"content": "vollständige neue Fassung der Datei"}.',
].join('\n');

const RULES_NEXT = [
  'Du führst ein Interview, um die Datei „Wissen über mich“ sinnvoll zu ergänzen.',
  'Schlage genau eine neue, konkrete Frage auf Deutsch vor, die zur bisherigen Datei passt und noch nicht gestellt wurde.',
  'Die Fragen dürfen ruhig ins Private gehen: Hobbys, Freizeit, Vorlieben, Ehrenamt, Reisen, Musik, Sport, Essen und Alltag. Fragen zu Arbeit und Projekten nur, wenn die Datei dazu noch deutlich zu wenig enthält.',
  'Frage nicht nach etwas, das schon in der Datei steht. Vertiefe lieber ein Hobby oder Interesse, das dort nur kurz vorkommt.',
  'Frage nicht nach Gesundheit, Medikamenten, Religion, politischen Ansichten, sexueller Orientierung, Herkunft, Finanzen, Zugangsdaten oder anderen Personen.',
  'Ist nichts Sinnvolles mehr zu fragen, antworte mit {"done": true}.',
  'Antworte ausschließlich mit JSON: {"title": "kurzer Abschnittstitel", "question": "die Frage"} oder {"done": true}.',
].join('\n');

/** Antwort zur aktuellen Frage einarbeiten und die nächste Frage bestimmen. */
export async function answerInterview(input: InterviewInput): Promise<InterviewStep> {
  let draft = input.draft;
  let content: string | null = null;
  if (input.answer && input.answer.trim()) {
    content = await merge(input.title, input.question, input.answer.trim(), draft);
    draft = content;
  }

  const next = input.step + 1;
  if (next < TOPICS.length) {
    return { step: next, title: TOPICS[next].title, question: TOPICS[next].question, content, done: false };
  }
  if (next >= TOPICS.length + MAX_DYNAMIC) return finish(next, draft, content);

  const proposal = await proposeNext(draft, input.asked).catch((err) => {
    console.warn(`Geführter Modus: keine weitere Frage (${(err as Error).message})`);
    return null;
  });
  if (!proposal) return finish(next, draft, content);
  return { step: next, title: proposal.title, question: proposal.question, content, done: false };
}

const RULES_POLISH = [
  'Du überarbeitest die Datei „Wissen über mich“ abschließend.',
  'Ordne sie sinnvoll: klare Abschnitte in sinnvoller Reihenfolge, Doppelungen zusammenführen, Formulierungen kurz und sachlich.',
  'Behalte jede Angabe des Nutzers. Füge nichts hinzu und lasse nichts weg, außer Doppelungen.',
  'Entferne Angaben zu Gesundheit, Medikamenten, Religion, politischen Ansichten, sexueller Orientierung, Herkunft, Finanzen, Zugangsdaten und Angaben über andere Personen.',
  'Antworte ausschließlich mit JSON: {"content": "vollständige überarbeitete Datei"}.',
].join('\n');

/** Abschluss: Datei am Ende ordnen lassen. Scheitert das, bleibt die bisherige Fassung. */
async function finish(step: number, draft: string, content: string | null): Promise<InterviewStep> {
  const base = content ?? draft;
  if (!base.trim()) return { step, title: null, question: null, content, done: true };
  const polished = await askModel(RULES_POLISH, [{ role: 'user', content: `Datei:\n${base}` }])
    .then(parseContent)
    .catch((err) => {
      console.warn(`Geführter Modus: Überarbeitung übersprungen (${(err as Error).message})`);
      return null;
    });
  return { step, title: null, question: null, content: polished ?? content, done: true };
}

async function merge(title: string, question: string, answer: string, draft: string): Promise<string> {
  const system = [RULES_MERGE, `Thema: ${title}`].join('\n\n');
  const user = [
    `Aktuelle Datei:\n${draft.trim() ? draft : '(noch leer)'}`,
    `Frage: ${question}`,
    `Antwort des Nutzers: ${answer}`,
  ].join('\n\n');
  const raw = await askModel(system, [{ role: 'user', content: user }]);
  return parseContent(raw);
}

async function proposeNext(draft: string, asked: string[]): Promise<{ title: string; question: string } | null> {
  const user = [
    `Aktuelle Datei:\n${draft.trim() ? draft : '(noch leer)'}`,
    `Bereits gestellte Fragen:\n${asked.length ? asked.map((q) => `- ${q}`).join('\n') : '(keine)'}`,
  ].join('\n\n');
  const raw = await askModel(RULES_NEXT, [{ role: 'user', content: user }]);
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error('Die Antwort des Modells war kein lesbares JSON.');
  }
  if (data.done === true) return null;
  const title = typeof data.title === 'string' ? data.title.trim().slice(0, 80) : '';
  const question = typeof data.question === 'string' ? data.question.trim().slice(0, 300) : '';
  if (!title || !question) return null;
  const lower = question.toLocaleLowerCase('de-DE');
  if (asked.some((q) => q.toLocaleLowerCase('de-DE') === lower)) return null;
  return { title, question };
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
