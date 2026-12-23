import { chatStream, ollamaUrl, type ChatMessage, type ToolDef } from '../ollama.js';
import { runTool, TOOLS } from '../tools.js';
import { agentModel, beginRun } from '../agentStatus.js';

/**
 * Recherche-Agent: beantwortet eine Frage mit Hilfe der Websuche (Tools-Dienst: Vane oder Firecrawl, je nach Verfügbarkeit).
 * Ein eigener Lauf, unabhängig vom Chat: nur das Werkzeug `research`, keine Denkphase, kein Verlauf.
 */

export interface ResearchAgentResult {
  answer: string;
  sources: { title: string; url: string }[];
  model: string;
}

const SYSTEM = [
  'Du bist der Recherche-Agent von Apex.',
  'Recherchiere die Frage mit dem Werkzeug research. Formuliere die Suchanfrage präzise.',
  'Antworte danach auf Deutsch, knapp und sachlich, nur mit dem, was in den Suchergebnissen steht.',
  'Nenne die Quellen am Ende als Liste mit Titel und Adresse.',
].join(' ');

const RESEARCH_TOOL = TOOLS.filter((t): t is ToolDef => t.function.name === 'research');

interface ResearchPayload {
  answer?: string;
  sources?: { title: string; url: string }[];
  error?: string;
}

function parse(raw: string): ResearchPayload {
  try {
    return JSON.parse(raw) as ResearchPayload;
  } catch {
    return { error: 'ungültige Antwort vom Werkzeug' };
  }
}

async function complete(base: string, model: string, messages: ChatMessage[], tools?: ToolDef[]) {
  const res = await chatStream(base, {
    model,
    messages,
    tools,
    think: false,
    signal: AbortSignal.timeout(180000),
    onToken: () => {},
  });
  return res;
}

export async function runResearchAgent(question: string): Promise<ResearchAgentResult> {
  const done = beginRun('research', question);
  try {
    const result = await runResearch(question);
    done();
    return result;
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

async function runResearch(question: string): Promise<ResearchAgentResult> {
  const base = ollamaUrl();
  const model = agentModel('research');
  if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
  if (!model) throw new Error('Kein Modell gewählt');

  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: question },
  ];

  // 1. Runde: das Modell soll die Suche selbst anstoßen.
  const first = await complete(base, model, messages, RESEARCH_TOOL);
  let payload: ResearchPayload;

  const call = first.toolCalls?.find((c) => c.function.name === 'research');
  if (call) {
    payload = parse(await runTool('research', call.function.arguments));
  } else {
    // Kein Werkzeugaufruf: die Suche direkt mit der Frage starten, damit trotzdem Quellen kommen.
    payload = parse(await runTool('research', { query: question }));
  }

  if (payload.error) throw new Error(payload.error);
  const sources = payload.sources ?? [];

  // 2. Runde: aus den Suchergebnissen eine Antwort formulieren (ohne Werkzeuge).
  const summary = await complete(base, model, [
    ...messages,
    {
      role: 'user',
      content: `Suchergebnisse:\n${payload.answer ?? ''}\n\nQuellen:\n${sources
        .map((s, i) => `${i + 1}. ${s.title} – ${s.url}`)
        .join('\n')}\n\nBeantworte die Frage auf dieser Grundlage.`,
    },
  ]);

  return { answer: summary.text.trim(), sources, model };
}
