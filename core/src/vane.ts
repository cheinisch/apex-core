/**
 * Anbindung an Vane (KI-Antwortmaschine mit Websuche über SearXNG), läuft als eigene Instanz im Netz.
 * Der Core fragt Vane nach den eingerichteten Modellen und schickt die Suche an `POST /api/search`.
 * Nur `message` und die Quellen gehen zurück ans Chat-Modell; der Rohtext der Quellen bleibt draußen.
 */

const VANE_URL = (process.env.APEX_VANE_URL ?? '').replace(/\/+$/, '');
const CHAT_PROVIDER = process.env.APEX_VANE_CHAT_PROVIDER ?? 'MyOllama';
const CHAT_MODEL = process.env.APEX_VANE_CHAT_MODEL ?? 'llama3.1:8b';
const EMBED_PROVIDER = process.env.APEX_VANE_EMBED_PROVIDER ?? 'Transformers';
const EMBED_MODEL = process.env.APEX_VANE_EMBED_MODEL ?? 'Xenova/all-MiniLM-L6-v2';

interface VaneModel { name: string; key: string }
interface VaneProvider { id: string; name: string; chatModels: VaneModel[]; embeddingModels: VaneModel[] }
interface VaneSource { metadata?: { title?: string; url?: string } }

let providerCache: VaneProvider[] | null = null;

async function providers(): Promise<VaneProvider[]> {
  if (!providerCache) {
    const r = await fetch(`${VANE_URL}/api/providers`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`Vane antwortet mit ${r.status}`);
    providerCache = ((await r.json()) as { providers: VaneProvider[] }).providers;
  }
  return providerCache;
}

/** Sucht Provider-ID und Modell-Schlüssel anhand von Provider-Name und Modell-Name. */
function resolve(list: VaneProvider[], providerName: string, model: string, kind: 'chatModels' | 'embeddingModels') {
  const provider = list.find((p) => p.name === providerName);
  if (!provider) throw new Error(`Vane-Provider "${providerName}" nicht gefunden`);
  const m = provider[kind].find((x) => x.name === model || x.key === model);
  if (!m) throw new Error(`Modell "${model}" bei Vane-Provider "${providerName}" nicht gefunden`);
  return { providerId: provider.id, key: m.key };
}

export interface ResearchResult {
  answer: string;
  sources: { title: string; url: string }[];
}

export async function vaneSearch(query: string): Promise<ResearchResult> {
  if (!VANE_URL) throw new Error('Vane ist nicht konfiguriert (APEX_VANE_URL fehlt)');
  try {
    const list = await providers();
    const body = {
      chatModel: resolve(list, CHAT_PROVIDER, CHAT_MODEL, 'chatModels'),
      embeddingModel: resolve(list, EMBED_PROVIDER, EMBED_MODEL, 'embeddingModels'),
      optimizationMode: 'speed',
      sources: ['web'],
      query,
      history: [],
      stream: false,
    };
    const r = await fetch(`${VANE_URL}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`Vane-Suche fehlgeschlagen (${r.status})`);
    const data = (await r.json()) as { message?: string; sources?: VaneSource[] };
    return {
      answer: (data.message ?? '').slice(0, 4000),
      sources: (data.sources ?? []).slice(0, 6).map((s) => ({ title: s.metadata?.title ?? '', url: s.metadata?.url ?? '' })),
    };
  } catch (e) {
    providerCache = null; // beim nächsten Aufruf Provider-Liste neu lesen
    throw e;
  }
}
