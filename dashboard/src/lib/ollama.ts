/**
 * Typen und Hilfen rund um Ollama. Das Dashboard spricht Ollama nicht mehr direkt an: Modelle, Status,
 * Vorladen und Chat laufen über den Apex-Core (siehe `api.ts`: `/ollama/*` und `/chat/*`).
 */

export interface OllamaModel {
  name: string;
  size: number;
  modified_at: string;
  details?: { parameter_size?: string; quantization_level?: string; family?: string };
  /** Fähigkeiten, z. B. ["completion", "tools", "vision", "thinking"]. */
  capabilities?: string[];
}

/** Zustand des Chat-Modells, wie ihn der Core unter `GET /ollama/status` meldet. */
export interface OllamaState {
  configured: boolean;
  /** null = noch nicht geprüft. */
  reachable: boolean | null;
  model: string;
  available: string[];
  loaded: string[];
  /** Der Core lädt das Modell gerade vor. */
  loading: boolean;
  /** Laufende Antwort irgendeines Gesprächs. */
  phase: 'idle' | 'sending' | 'thinking' | 'answering' | 'tools';
}

/** Denkaufwand für Modelle mit einstellbarem "Thinking" (z. B. gpt-oss, qwen3, deepseek-r1). */
export type Effort = 'low' | 'medium' | 'high';

export function formatSize(bytes: number): string {
  return bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
