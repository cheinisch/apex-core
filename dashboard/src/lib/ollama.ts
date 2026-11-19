/**
 * Client für die Ollama-API (https://github.com/ollama/ollama/blob/main/docs/api.md).
 * Wird immer direkt vom Browser aufgerufen, mit der Adresse aus den Einstellungen
 * (lib/settings.ts) – dafür muss Ollama mit OLLAMA_ORIGINS=* o. ä. gestartet sein.
 */

export interface OllamaModel {
  name: string;
  size: number;
  modified_at: string;
  details?: { parameter_size?: string; quantization_level?: string; family?: string };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const base = (url: string) => url.replace(/\/+$/, '');

export async function listModels(url: string): Promise<OllamaModel[]> {
  let res: Response;
  try {
    res = await fetch(`${base(url)}/api/tags`);
  } catch {
    throw new Error('Ollama nicht erreichbar (Adresse oder CORS prüfen).');
  }
  if (!res.ok) throw new Error(`Ollama antwortet mit Fehler ${res.status}.`);
  const data = (await res.json()) as { models?: OllamaModel[] };
  return (data.models ?? []).sort((a, b) => a.name.localeCompare(b.name));
}

export async function version(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${base(url)}/api/version`);
    if (!res.ok) return null;
    return ((await res.json()) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

/** Streamt eine Chat-Antwort; onToken bekommt jedes neue Textstück. */
export async function chat(
  url: string,
  model: string,
  messages: OllamaMessage[],
  onToken: (t: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${base(url)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, stream: true }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    throw new Error('Ollama nicht erreichbar.');
  }
  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Ollama-Fehler ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { message?: { content?: string }; error?: string };
      if (msg.error) throw new Error(msg.error);
      if (msg.message?.content) onToken(msg.message.content);
    }
  }
}

export function formatSize(bytes: number): string {
  return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
