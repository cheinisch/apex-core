import { chatStream, ollamaUrl, type ChatMessage, type ToolDef } from '../ollama.js';
import { toolsPost } from '../tools.js';
import { agentModel, beginRun, type AgentId } from '../agentStatus.js';
import { readSettings } from '../settingsStore.js';
import { CALENDAR_TOOLS, runCalendarTool } from '../calendarTools.js';
import { appTimezone } from '../timezone.js';

/**
 * Fachagenten. Wetter (inklusive Himmel: Nordlicht, Astronomie, Raketenstarts), Warnungen, Aktien, Nachrichten und
 * Routen laufen in Python (`tools/app/specialists.py`, `tools/app/route_agent.py`); der Core reicht nur Ollama-Adresse,
 * Modell, Zeitzone und Einstellungen durch. Nur der Termin- und Aufgaben-Agent läuft noch in Node (er braucht die
 * Nextcloud-Zugangsdaten aus dem Core) und ist noch zu migrieren.
 */

export const SPECIALIST_IDS = ['weather', 'warnings', 'stocks', 'news', 'calendar', 'route'] as const;
export type SpecialistId = (typeof SPECIALIST_IDS)[number];

/** Agenten, die komplett im Tools-Dienst laufen und unter `POST /agents/<id>` erreichbar sind. */
const PYTHON_AGENTS = ['weather', 'warnings', 'stocks', 'news'] as const;
type PythonAgentId = (typeof PYTHON_AGENTS)[number];

const DESCRIPTIONS: Record<SpecialistId, string> = {
  weather:
    'Wetter und Himmel: aktuelles Wetter und Vorhersage für einen Ort, Nordlicht-Lage, Mondphase, Sterne, Planeten, Milchstraße, Meteorströme und anstehende Raketenstarts. Nur aufrufen, wenn der Nutzer ausdrücklich danach fragt.',
  warnings:
    'Aktive Wetterwarnungen des DWD und Bevölkerungsschutz-Warnungen (MoWaS, NINA) für einen Ort. Nur aufrufen, wenn der Nutzer ausdrücklich nach Warnungen fragt.',
  stocks: 'Aktienkurse abrufen (z. B. AAPL oder SAP.DE). Nur aufrufen, wenn der Nutzer nach einem Kurs fragt.',
  news: 'Aktuelle Nachrichten aus RSS-Feeds, optional nach Stichwort. Nur aufrufen, wenn der Nutzer nach Nachrichten fragt.',
  calendar:
    'Termine und Aufgaben in Nextcloud abrufen, anlegen oder erledigen. Nur aufrufen, wenn der Nutzer ausdrücklich nach Terminen oder Aufgaben fragt oder etwas davon anlegen will.',
  route:
    'Strecke und Fahrzeit zwischen zwei Orten berechnen (Profil laut Einstellungen). Nur aufrufen, wenn der Nutzer nach einer Route, Entfernung oder Fahrzeit fragt.',
};

export interface SpecialistResult {
  answer: string;
  model: string;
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

/** Standort und Himmelsquellen aus den Einstellungen; eine abgeschaltete Quelle fehlt im Body. */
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

async function runPythonAgent(id: PythonAgentId, question: string): Promise<SpecialistResult> {
  const body = { ...baseBody(id, question), ...(id === 'weather' ? skyBody() : {}) };
  // Die Schutzzeit im Tools-Dienst ist länger als die der Schleife; ein Fehler dort kommt als 502 mit Meldung.
  return toolsPost<SpecialistResult>(`/agents/${id}`, body);
}

/** Routen-Agent im Tools-Dienst. `origin` ist der aktuelle Standort, falls der Nutzer ihn geteilt hat. */
export async function runRouteAgentInPython(question: string, origin?: { lat: number; lon: number }): Promise<SpecialistResult> {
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

const MAX_ROUNDS = 4;

/** Aktuelles Datum und Uhrzeit in der eingestellten Zeitzone, damit relative Angaben wie „morgen“ stimmen. */
function nowContext(): string {
  const tz = appTimezone();
  const now = new Date().toLocaleString('de-DE', { timeZone: tz, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `Jetzt ist es ${now} (Zeitzone ${tz}). Zeitangaben in Werkzeugaufrufen gelten in dieser Zeitzone.`;
}

const CALENDAR_SYSTEM = [
  'Du bist der Termin- und Aufgaben-Agent von Apex (Nextcloud).',
  'Nutze für Termine und Aufgaben immer die Werkzeuge, erfinde keine Einträge.',
  'Lege nur an oder erledige, was der Nutzer ausdrücklich verlangt. Fehlen Titel oder Zeit, frage nach, statt zu raten.',
  'Antworte auf Deutsch, kurz: Bei Terminen Titel, Datum und Uhrzeit, bei Aufgaben Titel und Fälligkeit. Bei Angelegtem nenne, was genau angelegt wurde.',
].join(' ');

/** Noch in Node: Termin- und Aufgaben-Agent (Nextcloud-Zugangsdaten liegen im Core). Migrationsbedarf. */
async function runCalendarAgent(question: string): Promise<SpecialistResult> {
  const base = ollamaUrl();
  const model = agentModel('calendar');
  if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
  if (!model) throw new Error('Kein Modell gewählt');

  const tools: ToolDef[] = CALENDAR_TOOLS;
  const messages: ChatMessage[] = [
    { role: 'system', content: `${CALENDAR_SYSTEM} ${nowContext()}` },
    { role: 'user', content: question },
  ];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await chatStream(base, {
      model,
      messages,
      tools,
      think: false,
      signal: AbortSignal.timeout(180000),
      onToken: () => {},
    });
    if (!res.toolCalls?.length) return { answer: res.text.trim(), model };

    messages.push({ role: 'assistant', content: res.text ?? '', tool_calls: res.toolCalls });
    for (const call of res.toolCalls) {
      const out = await runCalendarTool(call.function.name, call.function.arguments);
      messages.push({ role: 'tool', content: out ?? JSON.stringify({ error: `unbekanntes Werkzeug "${call.function.name}"` }) });
    }
  }
  throw new Error('Zu viele Werkzeugaufrufe in Folge');
}

/** Führt einen Fachagenten aus und meldet den Lauf für die Agenten-Ansicht an. */
export async function runSpecialistAgent(id: SpecialistId, question: string): Promise<SpecialistResult> {
  const done = beginRun(id, question);
  try {
    const out =
      id === 'route' ? await runRouteAgentInPython(question) : id === 'calendar' ? await runCalendarAgent(question) : await runPythonAgent(id, question);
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
export async function runSpecialistTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  const id = SPECIALIST_IDS.find((k) => name === `ask_${k}_agent`);
  if (!id) return undefined;
  const question = String(args.question ?? '').trim();
  if (!question) return JSON.stringify({ error: 'keine Frage angegeben' });
  try {
    return JSON.stringify(await runSpecialistAgent(id, question));
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
