import { ollamaUrl, settingsModel, NUM_CTX } from './ollama.js';
import { MAX_PROFILE, readProfile } from './profileStore.js';

/*
 * Assistent für „Wissen über mich“: nimmt eine Nachricht des Nutzers entgegen und schlägt eine
 * geänderte Fassung der Markdown-Datei vor. Gespeichert wird nichts hier – der Vorschlag landet im
 * Editor, der Nutzer speichert selbst.
 */

export interface AssistTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistResult {
  reply: string;
  /** Vollständige neue Fassung der Datei, oder null, wenn nichts geändert werden soll. */
  content: string | null;
}

const RULES = [
  'Du pflegst die Datei „Wissen über mich“ für den Nutzer. Du erfasst, ergänzt oder änderst Angaben, die der Nutzer selbst nennt.',
  'Übernimm nur, was der Nutzer ausdrücklich sagt. Erfinde nichts und ergänze keine Vermutungen.',
  'Nimm NICHT auf: Gesundheit, Diagnosen, Medikamente, Religion, politische Ansichten, sexuelle Orientierung, Herkunft oder Ethnie, Finanzstand, Ausweis-, Konto- oder Kartennummern, Passwörter, Tokens, Zugangsdaten und Angaben über andere Personen. Sag dem Nutzer kurz, dass du das nicht aufnimmst.',
  'Ist eine Angabe unklar oder widersprüchlich, frage nach und ändere die Datei noch nicht.',
  'Die Datei ist Markdown, kurz und sachlich. Behalte bestehende Abschnitte und Angaben bei, außer der Nutzer will sie ändern oder löschen.',
  'Antworte ausschließlich mit JSON im Format {"reply": "kurze Antwort auf Deutsch für den Nutzer", "content": "vollständige neue Fassung der Datei" oder null, wenn du nichts ändern willst}.',
].join('\n');

export async function assistProfile(message: string, history: AssistTurn[]): Promise<AssistResult> {
  const current = readProfile().content;
  const system = [
    RULES,
    `Aktuelle Fassung der Datei:\n${current.trim() ? current : '(noch leer – die Datei ist noch nicht angelegt)'}`,
  ].join('\n\n');
  const raw = await askModel(system, [...history, { role: 'user', content: message }]);
  return parseResult(raw);
}

/** Ein JSON-Aufruf des Chat-Modells mit Systemprompt; gibt den Rohtext der Antwort zurück. */
export async function askModel(system: string, turns: AssistTurn[]): Promise<string> {
  const model = settingsModel();
  if (!model) throw new Error('Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren.');
  const res = await fetch(`${ollamaUrl()}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      options: { num_ctx: NUM_CTX },
      think: false,
      format: 'json',
      messages: [{ role: 'system', content: system }, ...turns],
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Error(`Ollama-Fehler ${res.status}`);
  const data = (await res.json()) as { message?: { content?: string } };
  return data.message?.content ?? '';
}

function parseResult(raw: string): AssistResult {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error('Die Antwort des Modells war kein lesbares JSON.');
  }
  const reply = typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim() : 'Ok.';
  let content: string | null = typeof data.content === 'string' && data.content.trim() ? data.content : null;
  if (content !== null && content.length > MAX_PROFILE) content = null;
  return { reply, content };
}
