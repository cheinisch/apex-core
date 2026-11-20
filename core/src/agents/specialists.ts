import { chatStream, ollamaUrl, type ChatMessage, type ToolDef } from '../ollama.js';
import { runTool, TOOLS, toolsPost } from '../tools.js';
import { agentModel, beginRun } from '../agentStatus.js';
import { readSettings } from '../settingsStore.js';
import { CALENDAR_TOOLS, runCalendarTool } from '../calendarTools.js';
import { appTimezone } from '../timezone.js';

/**
 * Fachagenten für Wetter, Aktienkurse und Nachrichten. Jeder hat einen eigenen Systemprompt und nur die
 * Werkzeuge, die er braucht. Sie laufen als eigener Auftrag (kein Verlauf) und liefern eine Antwort auf Deutsch.
 */

export const SPECIALIST_IDS = ['weather', 'warnings', 'stocks', 'news', 'calendar', 'route'] as const;
export type SpecialistId = (typeof SPECIALIST_IDS)[number];

/** Datenwerkzeuge für die Fachagenten; sie sind bewusst nicht Teil der Chat-Werkzeuge. */
const DATA_TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'get_stock_quote',
      description: 'Letzten Kurs einer Aktie abrufen. Symbol im Stooq-Format: US-Werte ohne Zusatz (AAPL), deutsche mit .DE (SAP.DE).',
      parameters: {
        type: 'object',
        properties: { symbol: { type: 'string', description: 'Börsenkürzel, z. B. AAPL oder SAP.DE' } },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_news',
      description: 'Aktuelle Meldungen aus den konfigurierten RSS-/Atom-Feeds abrufen, optional nach Stichwort gefiltert.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Stichwort, nach dem gefiltert wird (optional)' },
          limit: { type: 'number', description: 'Anzahl Meldungen, 1 bis 20 (Vorgabe 8)' },
        },
      },
    },
  },
];

const ALL_TOOLS: ToolDef[] = [...TOOLS, ...DATA_TOOLS, ...CALENDAR_TOOLS];

interface Specialist {
  description: string;
  system: string;
  tools: string[];
}

const SPECIALISTS: Record<Exclude<SpecialistId, 'route'>, Specialist> = {
  weather: {
    description: 'Aktuelles Wetter für einen Ort (Temperatur, Lage). Nur aufrufen, wenn der Nutzer ausdrücklich nach dem Wetter fragt.',
    system: [
      'Du bist der Wetter-Agent von Apex.',
      'Hole das Wetter immer mit den Werkzeugen, erfinde keine Werte. Warnungen sind nicht deine Aufgabe.',
      'Antworte auf Deutsch und kurz: Ort, Temperatur und Beschreibung des aktuellen Wetters.',
    ].join(' '),
    tools: ['get_weather', 'geocode_address'],
  },
  warnings: {
    description: 'Aktive Wetterwarnungen des DWD und Bevölkerungsschutz-Warnungen (MoWaS, NINA) für einen Ort. Nur aufrufen, wenn der Nutzer ausdrücklich nach Warnungen fragt.',
    system: [
      'Du bist der Warnungs-Agent von Apex.',
      'Hole Warnungen immer mit dem Werkzeug check_warnings, erfinde keine Warnungen.',
      'Antworte auf Deutsch in zwei getrennten Teilen: zuerst die DWD-Wetterwarnungen, danach die Bevölkerungsschutz-Warnungen (bund).',
      'Ist ein Teil leer, schreibe das ausdrücklich dazu. Nenne bei jeder Warnung Ereignis, Schwere, Gültigkeit und die Handlungsempfehlung, falls vorhanden.',
    ].join(' '),
    tools: ['check_warnings', 'geocode_address'],
  },
  stocks: {
    description: 'Aktienkurse abrufen (z. B. AAPL oder SAP.DE). Nur aufrufen, wenn der Nutzer nach einem Kurs fragt.',
    system: [
      'Du bist der Aktien-Agent von Apex.',
      'Ermittle Kurse immer mit dem Werkzeug get_stock_quote, erfinde keine Werte.',
      'Symbole: US-Werte ohne Zusatz, deutsche mit .DE. Nenne Kurs, Datum und Uhrzeit des Stands sowie Tagesspanne.',
      'Du gibst nur Daten wieder, keine Anlageempfehlung.',
    ].join(' '),
    tools: ['get_stock_quote'],
  },
  news: {
    description: 'Aktuelle Nachrichten aus RSS-Feeds, optional nach Stichwort. Nur aufrufen, wenn der Nutzer nach Nachrichten fragt.',
    system: [
      'Du bist der News-Agent von Apex.',
      'Hole Meldungen immer mit dem Werkzeug get_news, erfinde nichts.',
      'Antworte auf Deutsch mit einer kurzen Liste: Titel, Quelle, Datum und Link.',
    ].join(' '),
    tools: ['get_news'],
  },
  calendar: {
    description: 'Termine und Aufgaben in Nextcloud abrufen, anlegen oder erledigen. Nur aufrufen, wenn der Nutzer ausdrücklich nach Terminen oder Aufgaben fragt oder etwas davon anlegen will.',
    system: [
      'Du bist der Termin- und Aufgaben-Agent von Apex (Nextcloud).',
      'Nutze für Termine und Aufgaben immer die Werkzeuge, erfinde keine Einträge.',
      'Lege nur an oder erledige, was der Nutzer ausdrücklich verlangt. Fehlen Titel oder Zeit, frage nach, statt zu raten.',
      'Antworte auf Deutsch, kurz: Bei Terminen Titel, Datum und Uhrzeit, bei Aufgaben Titel und Fälligkeit. Bei Angelegtem nenne, was genau angelegt wurde.',
    ].join(' '),
    tools: ['list_events', 'create_event', 'list_tasks', 'create_task', 'complete_task'],
  },
};

/** Der Routen-Agent läuft in Python (tools/app/route_agent.py); hier nur die Beschreibung für `ask_route_agent`. */
const ROUTE_DESCRIPTION =
  'Strecke und Fahrzeit zwischen zwei Orten berechnen (Profil laut Einstellungen). Nur aufrufen, wenn der Nutzer nach einer Route, Entfernung oder Fahrzeit fragt.';

function descriptionOf(id: SpecialistId): string {
  return id === 'route' ? ROUTE_DESCRIPTION : SPECIALISTS[id].description;
}

/** Ruft den Python-Routen-Agenten auf; Ollama-Adresse, Modell und Routing-Einstellungen kommen aus dem Core. */
/** Routen-Agent im Tools-Dienst. `origin` ist der aktuelle Standort, falls der Nutzer ihn geteilt hat. */
export async function runRouteAgentInPython(question: string, origin?: { lat: number; lon: number }): Promise<SpecialistResult> {
  const base = ollamaUrl();
  const model = agentModel('route');
  if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
  if (!model) throw new Error('Kein Modell gewählt');
  const s = readSettings();
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(v as T) ? (v as T) : fallback;
  return toolsPost<SpecialistResult>('/agents/route', {
    query: question,
    ollama_url: base,
    model,
    timezone: appTimezone(),
    routing_provider: pick(s.routingProvider, ['osrm', 'valhalla'] as const, 'osrm'),
    routing_url: text(s.routingUrl) || undefined,
    geocoder_provider: pick(s.geocoderProvider, ['nominatim', 'photon'] as const, 'nominatim'),
    geocoder_url: text(s.geocoderUrl) || undefined,
    profile: pick(s.routingProfile, ['driving', 'cycling', 'walking'] as const, 'driving'),
    origin_lat: origin?.lat,
    origin_lon: origin?.lon,
  });
}

export interface SpecialistResult {
  answer: string;
  model: string;
}

const MAX_ROUNDS = 4;

/** Aktuelles Datum und Uhrzeit in der eingestellten Zeitzone, damit relative Angaben wie „morgen“ stimmen. */
function nowContext(): string {
  const tz = appTimezone();
  const now = new Date().toLocaleString('de-DE', { timeZone: tz, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `Jetzt ist es ${now} (Zeitzone ${tz}). Zeitangaben in Werkzeugaufrufen gelten in dieser Zeitzone.`;
}

/** Führt einen Fachagenten aus: Werkzeugrunden, bis das Modell antwortet (höchstens MAX_ROUNDS). */
export async function runSpecialistAgent(id: SpecialistId, question: string): Promise<SpecialistResult> {
  const done = beginRun(id, question);
  try {
    const out = id === 'route' ? await runRouteAgentInPython(question) : await runSpecialist(id, question);
    done();
    return out;
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

async function runSpecialist(id: Exclude<SpecialistId, 'route'>, question: string): Promise<SpecialistResult> {
  const spec = SPECIALISTS[id];
  const base = ollamaUrl();
  const model = agentModel(id);
  if (!base) throw new Error('Keine Ollama-Adresse hinterlegt');
  if (!model) throw new Error('Kein Modell gewählt');

  const tools = ALL_TOOLS.filter((t) => spec.tools.includes(t.function.name));
  const messages: ChatMessage[] = [
    { role: 'system', content: `${spec.system} ${nowContext()}` },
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
      messages.push({
        role: 'tool',
        content: (await runCalendarTool(call.function.name, call.function.arguments)) ?? (await runTool(call.function.name, call.function.arguments)),
      });
    }
  }
  throw new Error('Zu viele Werkzeugaufrufe in Folge');
}

/** Chat-Werkzeuge, mit denen das Chat-Modell einen Fachagenten beauftragt (`ask_<id>_agent`). */
export const SPECIALIST_TOOLS: ToolDef[] = SPECIALIST_IDS.map((id) => ({
  type: 'function',
  function: {
    name: `ask_${id}_agent`,
    description: descriptionOf(id),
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
