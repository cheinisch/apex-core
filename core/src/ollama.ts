/**
 * Ollama-Anbindung des Cores. Der Browser spricht Ollama nicht mehr direkt an – alles läuft hier.
 *
 * Adresse: die in den Einstellungen gespeicherte `ollamaUrl`, sonst die Umgebungsvariable `OLLAMA_URL`.
 */
import { readSettings } from './settingsStore.js';

export interface OllamaTag {
  name: string;
  size: number;
  modified_at: string;
  details?: { parameter_size?: string; quantization_level?: string; family?: string };
}

export interface ToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export type Effort = 'low' | 'medium' | 'high';

/** Kontextfenster für alle Modellaufrufe. Überall gleich, sonst lädt Ollama das Modell neu. */
export const NUM_CTX = Number(process.env.APEX_NUM_CTX) || 16384;

export function ollamaUrl(): string {
  const s = readSettings();
  const fromSettings = typeof s.ollamaUrl === 'string' ? s.ollamaUrl.trim() : '';
  return (fromSettings || process.env.OLLAMA_URL || '').replace(/\/+$/, '');
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const settingsModel = (): string => str(readSettings().model);
export const settingsAvailable = (): string[] => {
  const v = readSettings().availableModels;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

async function getJson<T>(base: string, path: string): Promise<T> {
  const r = await fetch(`${base}${path}`);
  if (!r.ok) throw new Error(`Ollama antwortet mit ${r.status}`);
  return (await r.json()) as T;
}

export async function version(base: string): Promise<string | null> {
  try {
    return ((await getJson<{ version?: string }>(base, '/api/version')).version) ?? null;
  } catch {
    return null;
  }
}

export async function tags(base: string): Promise<OllamaTag[]> {
  const data = await getJson<{ models?: OllamaTag[] }>(base, '/api/tags');
  return (data.models ?? []).sort((a, b) => a.name.localeCompare(b.name));
}

/** Fähigkeiten eines Modells (`capabilities`); ältere Versionen ohne Feld liefern einfach []. */
export async function capabilities(base: string, model: string): Promise<string[]> {
  try {
    const r = await fetch(`${base}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    if (!r.ok) return [];
    return ((await r.json()) as { capabilities?: string[] }).capabilities ?? [];
  } catch {
    return [];
  }
}

/** Geladene Modelle (`/api/ps`); `reachable` false, wenn Ollama nicht antwortet. */
export async function running(base: string): Promise<{ reachable: boolean; names: string[] }> {
  try {
    const r = await fetch(`${base}/api/ps`);
    if (!r.ok) return { reachable: true, names: [] };
    const data = (await r.json()) as { models?: { name?: string; model?: string }[] };
    const names = (data.models ?? []).flatMap((m) => [m.name, m.model].filter((x): x is string => !!x));
    return { reachable: true, names };
  } catch {
    return { reachable: false, names: [] };
  }
}

/** Lädt ein Modell in den Speicher (generate ohne Prompt laut Ollama-API). */
export async function preload(base: string, model: string, keepAlive = '5m'): Promise<void> {
  await fetch(`${base}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, keep_alive: keepAlive, options: { num_ctx: NUM_CTX } }),
  });
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  tools?: ToolDef[];
  think?: Effort | false;
  signal: AbortSignal;
  onToken: (text: string) => void;
  onThinking?: (text: string) => void;
}

/**
 * Streamt eine Chat-Antwort (NDJSON). Text geht über `onToken`; liefert das Modell stattdessen
 * Werkzeugaufrufe, kommen sie als `toolCalls` zurück und der Text dieser Runde ist leer.
 */
export async function chatStream(base: string, opts: ChatOptions): Promise<{ toolCalls?: ToolCall[]; text: string }> {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      stream: true,
      options: { num_ctx: NUM_CTX },
      ...(opts.think !== undefined ? { think: opts.think } : {}),
      ...(opts.tools?.length ? { tools: opts.tools } : {}),
    }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Ollama-Fehler ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  let toolCalls: ToolCall[] | undefined;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as {
        message?: { content?: string; thinking?: string; tool_calls?: ToolCall[] };
        error?: string;
      };
      if (msg.error) throw new Error(msg.error);
      if (msg.message?.thinking) opts.onThinking?.(msg.message.thinking);
      if (msg.message?.content) {
        text += msg.message.content;
        opts.onToken(msg.message.content);
      }
      if (msg.message?.tool_calls?.length) toolCalls = msg.message.tool_calls;
    }
  }
  return { toolCalls, text };
}

/** Lässt aus der ersten Frage einen kurzen Titel erzeugen (ohne Streaming, ohne Denken). */
export async function suggestTitle(base: string, model: string, question: string): Promise<string | null> {
  try {
    const r = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
      options: { num_ctx: NUM_CTX },
        think: false,
        messages: [
          {
            role: 'system',
            content: 'Antworte ausschließlich mit einem kurzen, treffenden Titel (max. 6 Wörter) für die folgende Nachricht. Keine Anführungszeichen, kein Punkt am Ende, keine Erklärung.',
          },
          { role: 'user', content: question },
        ],
      }),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { message?: { content?: string } };
    const t = data.message?.content?.trim().replace(/^["'„“]+|["'“]+$/g, '');
    return t ? t.slice(0, 80) : null;
  } catch {
    return null;
  }
}
