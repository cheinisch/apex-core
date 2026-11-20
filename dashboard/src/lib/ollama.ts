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
  /** Über /api/show nachgeladen (z. B. ["completion", "tools", "vision"]); fehlt, solange das noch läuft. */
  capabilities?: string[];
}

export interface OllamaToolCall {
  function: { name: string; arguments: Record<string, unknown> };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
}

/** Werkzeug-Beschreibung im Ollama/OpenAI-Function-Calling-Format (JSON Schema für die Parameter). */
export interface OllamaTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** Denkaufwand für Modelle mit einstellbarem "Thinking" (z. B. gpt-oss, qwen3, deepseek-r1). */
export type Effort = 'low' | 'medium' | 'high';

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

/**
 * Fähigkeiten eines Modells (z. B. "tools", "vision", "thinking") über /api/show.
 * Ältere Ollama-Versionen liefern kein `capabilities`-Feld – dann leeres Array statt Fehler,
 * damit eine Pille einfach ausbleibt statt den ganzen Modell-Lauf zu blockieren.
 */
export async function showModel(url: string, name: string): Promise<string[]> {
  try {
    const res = await fetch(`${base(url)}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { capabilities?: string[] };
    return data.capabilities ?? [];
  } catch {
    return [];
  }
}

/**
 * Im Speicher geladene Modelle (`/api/ps`) und ob Ollama erreichbar ist. `names` enthält Name und
 * Modell-Kennung je Eintrag. Ältere Ollama-Versionen ohne `/api/ps` gelten trotzdem als erreichbar,
 * nur ohne Lade-Information.
 */
export async function runningModels(url: string): Promise<{ reachable: boolean; names: string[] }> {
  try {
    const res = await fetch(`${base(url)}/api/ps`);
    if (!res.ok) return { reachable: true, names: [] };
    const data = (await res.json()) as { models?: { name?: string; model?: string }[] };
    const names = (data.models ?? []).flatMap((m) => [m.name, m.model].filter((x): x is string => !!x));
    return { reachable: true, names };
  } catch {
    return { reachable: false, names: [] };
  }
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

/**
 * Streamt eine Chat-Antwort; onToken bekommt jedes neue Textstück.
 * `think` steuert das Denken unterstützender Modelle: false schaltet es aus,
 * ein Aufwand (low/medium/high) schaltet es mit entsprechender Tiefe ein.
 * `tools` beschreibt verfügbare Werkzeuge (Function Calling); unterstützt das Modell
 * das nicht, liefert Ollama einen Fehler – der Aufrufer fängt das ab und versucht es
 * ohne Werkzeuge erneut (siehe useChat.ts).
 * Entscheidet sich das Modell für einen Werkzeugaufruf, bricht das Streaming ohne
 * Text ab und gibt die angeforderten Aufrufe zurück, statt sie zu beantworten.
 */
export async function chat(
  url: string,
  model: string,
  messages: OllamaMessage[],
  onToken: (t: string) => void,
  signal?: AbortSignal,
  think?: Effort | false,
  tools?: OllamaTool[],
): Promise<{ toolCalls?: OllamaToolCall[] }> {
  let res: Response;
  try {
    res = await fetch(`${base(url)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        ...(think !== undefined ? { think } : {}),
        ...(tools?.length ? { tools } : {}),
      }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return {};
    throw new Error('Ollama nicht erreichbar.');
  }
  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Ollama-Fehler ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let toolCalls: OllamaToolCall[] | undefined;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { message?: { content?: string; tool_calls?: OllamaToolCall[] }; error?: string };
      if (msg.error) throw new Error(msg.error);
      if (msg.message?.content) onToken(msg.message.content);
      if (msg.message?.tool_calls?.length) toolCalls = msg.message.tool_calls;
    }
  }
  return { toolCalls };
}

/** Lässt aus der ersten Frage eines Gesprächs einen kurzen, passenden Titel erzeugen. */
export async function suggestTitle(url: string, model: string, question: string): Promise<string | null> {
  try {
    const res = await fetch(`${base(url)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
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
    if (!res.ok) return null;
    const data = (await res.json()) as { message?: { content?: string } };
    const t = data.message?.content?.trim().replace(/^["'„“]+|["'“]+$/g, '');
    return t ? t.slice(0, 80) : null;
  } catch {
    return null;
  }
}

export function formatSize(bytes: number): string {
  return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
