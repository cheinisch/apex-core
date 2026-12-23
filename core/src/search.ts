import { agentModel } from './agentStatus.js';
import { ollamaUrl } from './ollama.js';
import { authHeaders, baseUrl } from './openaiTts.js';
import { readSettings } from './settingsStore.js';
import { vaneModels, vaneUrl } from './tools.js';

/*
 * Websuche: Der Core gibt alles mit, was eingerichtet ist (Vane und Firecrawl); der Tools-Dienst nimmt, was
 * erreichbar ist. Der Firecrawl-Schlüssel liegt verschlüsselt in der Zeile `firecrawl`, ist an die Adresse
 * gebunden und wird nie ausgeliefert.
 */

/** Firecrawl-Adresse aus den Einstellungen, ohne Versionsanhang; leer, wenn nichts Gültiges gesetzt ist. */
export function firecrawlUrl(): string {
  return baseUrl(readSettings().firecrawlUrl).replace(/\/v[12]$/, '');
}

export function firecrawlKey(url: string): string | undefined {
  return authHeaders(url, 'firecrawl').Authorization?.slice('Bearer '.length);
}

/** Such-Angaben für eine Anfrage an den Tools-Dienst. */
export function searchParams(): Record<string, string | undefined> {
  const url = firecrawlUrl();
  return {
    vane_url: vaneUrl(),
    ...vaneModels(),
    firecrawl_url: url || undefined,
    firecrawl_key: url ? firecrawlKey(url) : undefined,
    summary_ollama_url: ollamaUrl() || undefined,
    summary_model: agentModel('research') || undefined,
  };
}
