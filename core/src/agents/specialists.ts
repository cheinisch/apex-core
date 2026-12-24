import { ollamaUrl, type ToolDef } from '../ollama.js';
import { toolsPost } from '../tools.js';
import { agentModel, beginRun, type AgentId } from '../agentStatus.js';
import { readSettings } from '../settingsStore.js';
import { nextcloudConfig } from '../nextcloud.js';
import { appTimezone } from '../timezone.js';
import { activeFeeds } from '../newsStore.js';
import type { StockCardItem } from '../types.js';

/**
 * Fachagenten. Wetter, Astronomie (`astro`: Nordlicht, Mond, Sterne, Raketenstarts, Tierkreis), Warnungen, Aktien, Nachrichten und
 * Routen laufen in Python (`tools/app/specialists.py`, `tools/app/route_agent.py`); der Core reicht nur Ollama-Adresse,
 * Modell, Zeitzone und Einstellungen durch. Der Agent für Termine, Aufgaben und Notizen (`calendar`) läuft ebenfalls in
 * Python (`tools/app/calendar_agent.py`); der Core gibt ihm nur pro Anfrage die Nextcloud-Zugangsdaten mit.
 */

export const SPECIALIST_IDS = ['weather', 'astro', 'warnings', 'stocks', 'news', 'calendar', 'route'] as const;
export type SpecialistId = (typeof SPECIALIST_IDS)[number];

/** Agenten, die komplett im Tools-Dienst laufen und unter `POST /agents/<id>` erreichbar sind. */
const PYTHON_AGENTS = ['weather', 'astro', 'warnings', 'stocks', 'news'] as const;
type PythonAgentId = (typeof PYTHON_AGENTS)[number];

const DESCRIPTIONS: Record<SpecialistId, string> = {
  weather:
    'Wetter: aktuelles Wetter und Vorhersage für einen Ort. Nur aufrufen, wenn der Nutzer ausdrücklich nach dem Wetter fragt.',
  astro:
    'Astronomie und Weltraum: Nordlicht-Lage, Mondphasen, Mondentfernung (Perigäum, Apogäum, Supermond), Abstand des Mondes zu Planeten und Sternen, Planeten, Milchstraße, Meteorströme, anstehende Raketenstarts sowie Astrologie (Tierkreiszeichen, Planetenstände, Rückläufigkeit, Aspekte, Mondzeichen, Aszendent). Nur aufrufen, wenn der Nutzer ausdrücklich danach fragt.',
  warnings:
    'Aktive Wetterwarnungen des DWD und Bevölkerungsschutz-Warnungen (MoWaS, NINA) für einen Ort. Nur aufrufen, wenn der Nutzer ausdrücklich nach Warnungen fragt.',
  stocks: 'Aktienkurse abrufen (z. B. AAPL oder SAP.DE). Nur aufrufen, wenn der Nutzer nach einem Kurs fragt.',
  news:
    'Aktuelle Nachrichten und Meldungen aus den eingerichteten RSS-Feeds (Schlagzeilen, Neues zu einem Stichwort) und einzelne Artikel komplett lesen oder zusammenfassen. Aufrufen, wenn der Nutzer nach aktuellen Nachrichten, News, Schlagzeilen oder einem Artikel fragt.',
  calendar:
    'Termine, Aufgaben und Notizen in Nextcloud: abrufen, anlegen, Aufgaben erledigen, Notizen suchen, lesen, neu anlegen oder um Text ergänzen. Nur aufrufen, wenn der Nutzer ausdrücklich nach Terminen, Aufgaben oder Notizen fragt oder etwas davon anlegen will.',
  route:
    'Strecke und Fahrzeit zwischen zwei Orten berechnen (Profil laut Einstellungen). Nur aufrufen, wenn der Nutzer nach einer Route, Entfernung oder Fahrzeit fragt.',
};

export interface SpecialistResult {
  answer: string;
  model: string;
  /** Aktienkarten des Aktien-Agenten; gehen nicht ans Modell, sondern als Codeblock in die Chat-Antwort. */
  cards?: StockCardItem[];
}

export const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
export const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** Gemeinsame Angaben für alle Python-Agenten: Ollama, Modell, Zeitzone, Geocoder. */
export function baseBody(id: AgentId, question: string): Record<string, unknown> {
  const base = ollamaUrl();
  const model = agentModel(id);
  if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
  if (!model) throw new Error('Kein Modell gewählt');
  const s = readSettings();
  return {
    query: question,
    ollama_url: base,
    model,
    timezone: appTimezone(),
    geocoder_provider: pick(s.geocoderProvider, ['nominatim', 'photon'] as const, 'nominatim'),
    geocoder_url: text(s.geocoderUrl) || undefined,
  };
}

/** Standort und Himmelsquellen aus den Einstellungen (für den Astronomie-Agenten und den Supervisor); eine abgeschaltete Quelle fehlt im Body. */
export function skyBody(): Record<string, unknown> {
  const s = readSettings();
  const lat = Number(s.homeLat);
  const lon = Number(s.homeLon);
  const hasHome = s.homeLat != null && s.homeLon != null && Number.isFinite(lat) && Number.isFinite(lon);
  const kp = Number(s.auroraMinKp);
  const limit = Number(s.launchesLimit);
  return {
    home_name: text(s.homeName) || undefined,
    home_lat: hasHome ? lat : undefined,
    home_lon: hasHome ? lon : undefined,
    aurora_min_kp: s.auroraEnabled === false ? undefined : Number.isFinite(kp) && kp >= 1 && kp <= 9 ? kp : 7,
    astronomy: s.astronomyEnabled !== false,
    launches_limit: s.launchesEnabled === false ? undefined : Number.isFinite(limit) && limit >= 1 && limit <= 10 ? Math.round(limit) : 5,
  };
}

/** Feeds des News-Agenten aus den Einstellungen (nur aktive); leer heißt: keine eingerichtet, der Agent sagt das. */
export function newsBody(): Record<string, unknown> {
  return { news_feeds: activeFeeds() };
}

async function runPythonAgent(id: PythonAgentId, question: string): Promise<SpecialistResult> {
  const body = { ...baseBody(id, question), ...(id === 'astro' ? skyBody() : {}), ...(id === 'news' ? newsBody() : {}) };
  // Die Schutzzeit im Tools-Dienst ist länger als die der Schleife; ein Fehler dort kommt als 502 mit Meldung.
  return toolsPost<SpecialistResult>(`/agents/${id}`, body);
}

/** Aktueller Standort des Nutzers; gilt nur für eine Anfrage und wird nie gespeichert. */
export type Origin = { lat: number; lon: number };

/** Routen-Agent im Tools-Dienst. `origin` ist der aktuelle Standort, falls der Nutzer ihn geteilt hat. */
export async function runRouteAgentInPython(question: string, origin?: Origin): Promise<SpecialistResult> {
  const s = readSettings();
  const { geocoder_provider, geocoder_url, ...common } = baseBody('route', question);
  return toolsPost<SpecialistResult>('/agents/route', {
    ...common,
    routing_provider: pick(s.routingProvider, ['osrm', 'valhalla'] as const, 'osrm'),
    routing_url: text(s.routingUrl) || undefined,
    geocoder_provider,
    geocoder_url,
    profile: pick(s.routingProfile, ['driving', 'cycling', 'walking'] as const, 'driving'),
    origin_lat: origin?.lat,
    origin_lon: origin?.lon,
  });
}

/** Agent für Termine, Aufgaben und Notizen im Tools-Dienst; die Nextcloud-Zugangsdaten gehen nur mit dieser Anfrage mit. */
async function runCalendarAgentInPython(question: string): Promise<SpecialistResult> {
  const cfg = nextcloudConfig();
  if (!cfg) throw new Error('Nextcloud ist nicht verbunden – bitte in den Einstellungen unter Dienste eintragen.');
  const { geocoder_provider, geocoder_url, ...common } = baseBody('calendar', question);
  return toolsPost<SpecialistResult>('/agents/calendar', { ...common, cfg });
}

/** Führt einen Fachagenten aus und meldet den Lauf für die Agenten-Ansicht an. */
export async function runSpecialistAgent(id: SpecialistId, question: string, origin?: Origin): Promise<SpecialistResult> {
  const done = beginRun(id, question);
  try {
    const out =
      id === 'route' ? await runRouteAgentInPython(question, origin) : id === 'calendar' ? await runCalendarAgentInPython(question) : await runPythonAgent(id, question);
    done();
    return out;
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

/** Chat-Werkzeuge, mit denen das Chat-Modell einen Fachagenten beauftragt (`ask_<id>_agent`). */
export const SPECIALIST_TOOLS: ToolDef[] = SPECIALIST_IDS.map((id) => ({
  type: 'function',
  function: {
    name: `ask_${id}_agent`,
    description: DESCRIPTIONS[id],
    parameters: {
      type: 'object',
      properties: { question: { type: 'string', description: 'Frage oder Auftrag an den Agenten, möglichst genau' } },
      required: ['question'],
    },
  },
}));

/** Führt einen `ask_<id>_agent`-Aufruf aus. Gibt `undefined` zurück, wenn es kein Fachagent-Werkzeug ist. */
export async function runSpecialistTool(
  name: string,
  args: Record<string, unknown>,
  cards?: StockCardItem[],
  origin?: Origin,
): Promise<string | undefined> {
  const id = SPECIALIST_IDS.find((k) => name === `ask_${k}_agent`);
  if (!id) return undefined;
  const question = String(args.question ?? '').trim();
  if (!question) return JSON.stringify({ error: 'keine Frage angegeben' });
  try {
    const { cards: found, ...result } = await runSpecialistAgent(id, question, origin);
    if (cards && Array.isArray(found)) cards.push(...found);
    return JSON.stringify(result);
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
