import { chatStream, ollamaUrl, type ChatMessage } from '../ollama.js';
import { agentModel, beginRun } from '../agentStatus.js';

/**
 * Programmier-Agent: schreibt Code zu einer Aufgabe. Er führt den Code nicht aus, es gibt keine Werkzeuge.
 * Ein Modell, ein Aufruf; das Ergebnis ist Markdown mit einem Codeblock, den der Chat anzeigt.
 */

export interface CodeAgentResult {
  answer: string;
  model: string;
}

const SYSTEM = [
  'Du bist der Programmier-Agent von Apex.',
  'Schreibe den Code, den die Aufgabe verlangt. Antworte auf Deutsch.',
  'Zuerst ein bis drei Sätze zur Lösung, dann der vollständige Code in genau einem Codeblock mit Sprachangabe.',
  'Führe den Code nicht aus. Nach dem Codeblock nur noch Hinweise, wenn sie wirklich nötig sind.',
].join(' ');

export async function runCodeAgent(task: string, language?: string): Promise<CodeAgentResult> {
  const done = beginRun('code', task);
  try {
    const base = ollamaUrl();
    const model = agentModel('code');
    if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
    if (!model) throw new Error('Kein Modell gewählt');

    const ask = language ? `Sprache: ${language}\n\nAufgabe: ${task}` : `Aufgabe: ${task}`;
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: ask },
    ];
    const res = await chatStream(base, {
      model,
      messages,
      think: false,
      signal: AbortSignal.timeout(300000),
      onToken: () => {},
    });
    done();
    return { answer: res.text.trim(), model };
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}
