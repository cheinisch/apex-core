/**
 * Werkzeuge, die das Chat-Modell per Function Calling aufrufen kann. Laufen jetzt im Core, nicht mehr im
 * Browser; sie sprechen den internen Tools-Dienst (apex-tools) an.
 */
import { searchParams } from './search.js';
import http from 'node:http';
import type { ToolDef } from './ollama.js';
import { readSettings } from './settingsStore.js';
import { appTimezone } from './timezone.js';
import type { WeatherCardData } from './types.js';
import { addPlannerTask, plannerTasks } from './plannerClient.js';
import { cleanDescription, cleanName, createProject, linkTask, listProjects, progressOf } from './projectStore.js';
import { beginRun } from './agentStatus.js';
import { mailConfig, mailPeriod } from './mail.js';
import { discoverChromecast } from './chromecast.js';
import { runCodeAgent } from './agents/code.js';
import { auroraEnabled, auroraMinKp } from './routes/aurora.js';
import { renderSalutation } from './salutations.js';
import { accountInfo } from './auth.js';

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

export const TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Wetter für einen Ort oder eine Adresse abfragen: aktuell, die nächsten Stunden und die Tage ab heute (Vorhersage bis etwa 7 Tage). Nur aufrufen, wenn der Nutzer ausdrücklich nach dem Wetter fragt. Für Fragen nach morgen, dem Wochenende oder den nächsten Tagen days setzen. Längere Aussichten (Wochen, Monate, Winter) gibt es nicht.',
      parameters: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'Ortsname oder Adresse, z. B. "Geisenheim" oder "Berlin, Alexanderplatz"' },
          days: { type: 'integer', minimum: 1, maximum: 7, description: 'Anzahl Tage ab heute, Standard 2' },
        },
        required: ['place'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_salutation',
      description:
        'Eine kurze, zufällige Begrüßung oder Verabschiedung passend zur Tageszeit des Nutzers liefern. ' +
        'Nur aufrufen, wenn der Nutzer ausdrücklich einen Gruß, eine Begrüßung oder eine Verabschiedung verlangt. ' +
        'Den gelieferten Text als Antwort ausgeben, nichts davor oder danach erfinden.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['greeting', 'farewell'], description: 'greeting = Begrüßung (Standard), farewell = Verabschiedung' },
          style: { type: 'string', enum: ['time', 'normal'], description: 'time = passend zur Tageszeit (Standard), normal = allgemein' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'geocode_address',
      description: 'Adresse oder Ortsname in geografische Koordinaten (Breiten-/Längengrad) übersetzen. Nur aufrufen, wenn der Nutzer ausdrücklich nach einem konkreten Ort oder einer Adresse fragt – nicht bei Begrüßungen oder allgemeinen Wörtern.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Adresse oder Ortsname' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'research',
      description:
        'Im Internet recherchieren (aktuelle Informationen, Nachrichten, Fakten) und eine Antwort mit Quellen liefern. ' +
        'Nur aufrufen, wenn der Nutzer ausdrücklich etwas recherchieren oder im Internet nachsehen lassen will.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Vollständige Frage in einem ganzen Satz (keine bloßen Stichwörter)' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_warnings',
      description:
        'Aktuelle Wetterwarnungen (DWD, z. B. Sturm/Starkregen/Frost) und Bevölkerungsschutz-Warnungen ' +
        '(MoWaS/KATWARN/BIWAPP/Hochwasser) für einen Ort abfragen. Gibt eine leere Liste zurück, wenn ' +
        'keine Warnungen aktiv sind. Nur aufrufen, wenn der Nutzer ausdrücklich nach Warnungen fragt.',
      parameters: {
        type: 'object',
        properties: { place: { type: 'string', description: 'Ortsname oder Adresse, z. B. "Geisenheim"' } },
        required: ['place'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_aurora',
      description:
        'Nordlicht-Lage abfragen (NOAA SWPC): aktueller Kp-Index, Kp-Vorhersage für 3 Tage und Sonnenwind (Bz, Geschwindigkeit). ' +
        'Liefert `alert`, wenn die Schwelle aus den Einstellungen erreicht ist. Nur aufrufen, wenn der Nutzer ausdrücklich nach Nordlicht oder Polarlicht fragt.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_code',
      description:
        'Code für eine Aufgabe schreiben lassen (Skript, HTML-Seite, Funktion, Konfiguration). Der Code wird dem Nutzer ' +
        'direkt im Chat gezeigt. Nur aufrufen, wenn der Nutzer ausdrücklich Code, ein Skript oder eine Datei schreiben lassen will.',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'Genaue Aufgabe mit allen Anforderungen aus der Nutzerfrage' },
          language: { type: 'string', description: 'Zielsprache, z. B. "html", "javascript", "python", "php", "css"' },
        },
        required: ['task'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_projects',
      description: 'Alle Projekte des Nutzers mit Status und Fortschritt auflisten. Nur aufrufen, wenn der Nutzer nach seinen Projekten fragt.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_project',
      description: 'Ein neues Projekt (Vorhaben mit mehreren Aufgaben) anlegen. Nur aufrufen, wenn der Nutzer ausdrücklich ein Projekt anlegen möchte.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name des Projekts, z. B. "Umbau Werkstatt"' },
          description: { type: 'string', description: 'Kurze Beschreibung, optional' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_task_to_project',
      description: 'Eine Aufgabe einem Projekt zuordnen. Gibt es die Aufgabe im Aufgabenplaner noch nicht, wird sie angelegt.',
      parameters: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'Name oder ID des Projekts' },
          task: { type: 'string', description: 'Titel der Aufgabe' },
        },
        required: ['project', 'task'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_planner_task',
      description:
        'Eine Aufgabe im Aufgabenplaner des Nutzers anlegen. Nur aufrufen, wenn der Nutzer ausdrücklich etwas ' +
        'eintragen, merken oder erinnern lassen will, oder wenn du eine Folgeaufgabe für ein vereinbartes Vorhaben setzen soll.',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Kurzer, aussagekräftiger Titel (höchstens 60 Zeichen): was zu tun ist, ohne Zeitangabe und ohne „erinnere mich“, z. B. "Steuerunterlagen einreichen"',
          },
          details: { type: 'string', description: 'Alles Weitere zur Aufgabe (Hintergrund, Orte, Namen, Links, Teilschritte). Weglassen, wenn es nichts gibt.' },
          due: {
            type: 'string',
            description: 'Fälligkeit als ISO-Zeitpunkt mit Zeitzone, z. B. "2026-12-01T09:00:00+01:00". Weglassen, wenn es keine Frist gibt.',
          },
          inMinutes: {
            type: 'number',
            description: 'Bei relativen Angaben („in 5 Minuten“, „in 2 Stunden“): Minuten ab jetzt. Dann due weglassen.',
          },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_chromecast',
      description:
        'Sucht Chromecast-Geräte im lokalen Netz (mDNS) und nennt Name, Modell und IP-Adresse. ' +
        'Für Fragen wie „welche Chromecasts gibt es“. Nur suchen, nichts abspielen.',
      parameters: {
        type: 'object',
        properties: {
          timeout: { type: 'number', description: 'Suchdauer in Sekunden, 1 bis 15. Standard 5.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_mail',
      description:
        'E-Mails aus dem Postfach des Nutzers auflisten: Absender, Betreff, Datum und ob ungelesen. ' +
        'Für Fragen wie „was habe ich verpasst“ oder „welche Mails kamen gestern rein“. Ohne Angaben: seit gestern. ' +
        'Danach die wichtigsten Mails nennen und einordnen. Keine Mailinhalte erfinden; der Text der Mails wird nicht geliefert.',
      parameters: {
        type: 'object',
        properties: {
          since: { type: 'string', description: 'Erster Tag als YYYY-MM-DD, z. B. "2026-11-19". Weglassen = gestern.' },
          until: { type: 'string', description: 'Letzter Tag als YYYY-MM-DD, einschließlich. Weglassen = heute.' },
        },
        required: [],
      },
    },
  },
];

interface GeoHit { displayName: string; lat: number; lon: number }

export async function toolsGet<T>(path: string): Promise<T> {
  const r = await fetch(`${TOOLS_URL}${path}`);
  if (r.status === 404) {
    const detail = await r.json().then((j) => (j as { detail?: string }).detail).catch(() => undefined);
    throw new Error(detail ?? 'Nicht gefunden');
  }
  if (!r.ok) throw new Error(`Werkzeugdienst antwortet mit ${r.status}`);
  return (await r.json()) as T;
}

export async function toolsPost<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${TOOLS_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(130000),
  });
  if (!r.ok) {
    const detail = await r.json().then((j) => (j as { detail?: string }).detail).catch(() => undefined);
    throw new Error(detail ?? `Werkzeugdienst antwortet mit ${r.status}`);
  }
  return (await r.json()) as T;
}

/**
 * Wie `toolsPost`, aber für Aufrufe, die länger als fünf Minuten dauern dürfen (Supervisor). Die eingebaute `fetch`-Funktion
 * von Node bricht eine Anfrage nach 300 s ohne Antwort ab, egal welches `AbortSignal` gesetzt ist; deshalb hier `node:http`.
 * `timeoutMs` gilt für das Warten auf die Antwort.
 */
export function toolsPostLong<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  const url = new URL(`${TOOLS_URL}${path}`);
  const payload = JSON.stringify(body);
  return new Promise<T>((resolve, reject) => {
    const req = http.request(
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          let data: unknown;
          try {
            data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            data = undefined;
          }
          if ((res.statusCode ?? 0) >= 400) {
            const detail = (data as { detail?: string } | undefined)?.detail;
            return reject(new Error(typeof detail === 'string' ? detail : `Werkzeugdienst antwortet mit ${res.statusCode}`));
          }
          if (data === undefined) return reject(new Error('Werkzeugdienst lieferte keine gültige Antwort'));
          resolve(data as T);
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`Werkzeugdienst antwortet nicht innerhalb von ${Math.round(timeoutMs / 1000)} s`)));
    req.on('error', reject);
    req.end(payload);
  });
}

/** Vane-Adresse aus den Einstellungen (IP + Port); leer, wenn nichts gesetzt ist. */
/** Gewählte Vane-Modelle aus den Einstellungen; nur gesetzte Felder, der Rest gilt als Vorgabe. */
export function vaneModels(): Record<string, string> {
  const s = readSettings();
  const pairs: [string, string][] = [
    ['chat_provider', 'vaneChatProvider'],
    ['chat_model', 'vaneChatModel'],
    ['embed_provider', 'vaneEmbedProvider'],
    ['embed_model', 'vaneEmbedModel'],
  ];
  const out: Record<string, string> = {};
  for (const [key, setting] of pairs) {
    const v = typeof s[setting] === 'string' ? (s[setting] as string).trim() : '';
    if (v) out[key] = v;
  }
  return out;
}

export function vaneUrl(): string | undefined {
  const s = readSettings();
  const host = typeof s.vaneHost === 'string' ? s.vaneHost.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '') : '';
  const port = typeof s.vanePort === 'string' ? s.vanePort.trim() : '';
  if (!host) return undefined;
  return `http://${host}${port ? `:${port}` : ''}`;
}

const geocode = (q: string) => toolsGet<GeoHit>(`/geocode?q=${encodeURIComponent(q)}`);

/**
 * Startet den Programmier-Agenten. Der Code geht als Markdown zurück an den Chat (`markdown`); das Modell
 * bekommt nur eine Bestätigung, damit es den Code nicht noch einmal ausschreibt.
 */
export async function writeCode(args: Record<string, unknown>): Promise<{ forModel: string; markdown?: string }> {
  const task = String(args.task ?? '').trim();
  if (!task) return { forModel: JSON.stringify({ error: 'keine Aufgabe angegeben' }) };
  const language = typeof args.language === 'string' && args.language.trim() ? args.language.trim() : undefined;
  try {
    const out = await runCodeAgent(task, language);
    return {
      forModel: JSON.stringify({ status: 'ok', hinweis: 'Der Code steht bereits im Chat. Wiederhole ihn nicht, fasse nur kurz zusammen.' }),
      markdown: out.answer,
    };
  } catch (e) {
    return { forModel: JSON.stringify({ error: (e as Error).message }) };
  }
}

/** Führt einen vom Modell angeforderten Werkzeugaufruf aus; das Ergebnis (JSON-Text) geht zurück ans Modell. */
interface ForecastResponse {
  current: WeatherCardData['current'];
  hours: { time: string; tempC: number; summary: string; precipMm: number | null }[];
  days: WeatherCardData['days'];
}

/**
 * Wetter für einen Ort. `forModel` ist die kurze Fassung für das Modell, `card` die Daten für die Wetterkarte
 * im Chat. Fehler kommen als `forModel`-JSON mit `error`, damit das Modell sie erklären kann.
 */
export async function weatherTool(args: Record<string, unknown>): Promise<{ forModel: string; card?: WeatherCardData }> {
  const place = String(args.place ?? '').trim();
  if (!place) return { forModel: JSON.stringify({ error: 'kein Ort angegeben' }) };
  const days = Math.min(7, Math.max(1, Math.round(Number(args.days) || 2)));
  try {
    const geo = await geocode(place);
    const f = await toolsGet<ForecastResponse>(
      `/weather/forecast?lat=${geo.lat}&lon=${geo.lon}&days=${days}&tz=${encodeURIComponent(appTimezone())}`,
    );
    const card: WeatherCardData = {
      place: geo.displayName,
      current: f.current,
      hours: f.hours.slice(0, 12).map(({ time, tempC, summary, precipMm }) => ({ time, tempC, summary, precipMm })),
      days: f.days,
    };
    const forModel = JSON.stringify({
      ort: geo.displayName,
      aktuell: f.current,
      tage: f.days,
      hinweis: 'Die Wetterkarte steht bereits im Chat. Fasse nur kurz zusammen und nenne keine Werte, die nicht oben stehen.',
    });
    return { forModel, card };
  } catch (e) {
    return { forModel: JSON.stringify({ error: (e as Error).message }) };
  }
}

const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Datum YYYY-MM-DD um n Tage verschieben (ohne Zeitzonenfehler, da mit Mittag UTC gerechnet). */
function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  try {
    switch (name) {
      case 'get_weather':
        return (await weatherTool(args)).forModel;
      case 'get_salutation': {
        const kind = args.kind === 'farewell' ? 'farewell' : 'greeting';
        const style = args.style === 'normal' ? 'normal' : 'time';
        return JSON.stringify(renderSalutation({ kind, style, timezone: appTimezone(), name: accountInfo()?.displayName ?? null }));
      }
      case 'geocode_address': {
        const query = String(args.query ?? '').trim();
        if (!query) return JSON.stringify({ error: 'keine Adresse angegeben' });
        return JSON.stringify(await geocode(query));
      }
      case 'check_warnings': {
        const place = String(args.place ?? '').trim();
        if (!place) return JSON.stringify({ error: 'kein Ort angegeben' });
        const geo = await geocode(place);
        const w = await toolsGet<unknown>(`/warnings?lat=${geo.lat}&lon=${geo.lon}`);
        return JSON.stringify({ place: geo.displayName, ...(w as object) });
      }
      case 'check_aurora': {
        if (!auroraEnabled()) return JSON.stringify({ error: 'Nordlicht-Quelle ist in den Einstellungen abgeschaltet' });
        return JSON.stringify(await toolsGet(`/aurora?min_kp=${auroraMinKp()}`));
      }
      case 'research': {
        const query = String(args.query ?? '').trim();
        if (!query) return JSON.stringify({ error: 'keine Suchanfrage angegeben' });
        const done = beginRun('research', query);
        try {
          const out = await toolsPost('/research', { query, ...searchParams() });
          done();
          return JSON.stringify(out);
        } catch (e) {
          done((e as Error).message);
          throw e;
        }
      }
      case 'write_code':
        return (await writeCode(args)).forModel;
      case 'find_chromecast': {
        const timeout = typeof args.timeout === 'number' ? Math.min(15, Math.max(1, args.timeout)) : 5;
        const r = await discoverChromecast(timeout);
        return JSON.stringify({
          status: 'ok',
          anzahl: r.devices.length,
          geraete: r.devices.map((d) => ({ name: d.name, modell: d.model, ip: d.host, port: d.port })),
        });
      }
      case 'check_mail': {
        if (!mailConfig()) return JSON.stringify({ error: 'Postfach ist nicht verbunden' });
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: appTimezone() });
        const since = isIsoDate(args.since) ? args.since : addDays(today, -1);
        const until = isIsoDate(args.until) ? args.until : today;
        const mails = await mailPeriod('INBOX', since, addDays(until, 1), 30);
        return JSON.stringify({
          status: 'ok',
          zeitraum: { von: since, bis: until },
          anzahl: mails.length,
          nachrichten: mails.map((m) => ({ von: m.from, betreff: m.subject, datum: m.date, ungelesen: m.unseen })),
        });
      }
      case 'create_planner_task': {
        let title = String(args.title ?? '').trim();
        if (!title) return JSON.stringify({ error: 'kein Titel angegeben' });
        let details = String(args.details ?? '').trim();
        // Überlange Titel kürzen; der volle Wortlaut bleibt in den Details.
        if (title.length > 80) {
          details = [title, details].filter(Boolean).join('\n\n');
          title = `${title.slice(0, 79).trimEnd()}…`;
        }
        let due = typeof args.due === 'string' && args.due.trim() ? args.due.trim() : null;
        // Relative Angaben rechnet der Core, nicht das Modell.
        const inMinutes = Number(args.inMinutes);
        if (Number.isFinite(inMinutes) && inMinutes > 0 && inMinutes <= 525_600) {
          due = new Date(Date.now() + inMinutes * 60_000).toISOString();
        } else if (due && Date.parse(due) < Date.now() - 60_000) {
          // Sonst meldet der Planer die Aufgabe sofort als fällig.
          return JSON.stringify({ error: `due liegt in der Vergangenheit; jetzt ist ${new Date().toISOString()}. Korrigiere due oder nutze inMinutes.` });
        }
        // Die Herkunft legt der Core fest: vom Modell angelegte Aufgaben sind immer `agent`.
        const task = await toolsPost<{ id: string; title: string; due: string | null }>('/planner/tasks', {
          title,
          details,
          due,
          source: 'agent',
        });
        return JSON.stringify({ status: 'ok', id: task.id, title: task.title, due: task.due });
      }
      case 'list_projects': {
        const tasks = new Map((await plannerTasks()).map((t) => [t.id, t]));
        return JSON.stringify({
          projekte: listProjects().map((p) => {
            const pr = progressOf(p.taskIds, tasks);
            return { id: p.id, name: p.name, status: p.status, fortschritt: `${pr.done} von ${pr.total} erledigt` };
          }),
        });
      }
      case 'create_project': {
        const name = cleanName(args.name);
        if (!name) return JSON.stringify({ error: 'kein Name angegeben' });
        const description = cleanDescription(args.description) ?? '';
        const p = createProject({ name, description, status: 'aktiv' });
        return JSON.stringify({ status: 'ok', id: p.id, name: p.name });
      }
      case 'add_task_to_project': {
        const ref = String(args.project ?? '').trim();
        const title = String(args.task ?? '').trim();
        if (!ref || !title) return JSON.stringify({ error: 'Projekt und Aufgabe angeben' });
        const all = listProjects();
        const project = all.find((p) => p.id === ref) ?? all.find((p) => p.name.toLowerCase() === ref.toLowerCase());
        if (!project) return JSON.stringify({ error: `Projekt "${ref}" nicht gefunden`, vorhandene: all.map((p) => p.name) });
        // Vorhandene offene Aufgabe mit gleichem Titel wiederverwenden, sonst im Planer anlegen.
        const open = (await plannerTasks()).find((t) => !t.done && t.title.toLowerCase() === title.toLowerCase());
        const task = open ?? (await addPlannerTask(title));
        linkTask(project.id, task.id);
        return JSON.stringify({ status: 'ok', projekt: project.name, aufgabe: task.title, neu: !open });
      }
      default:
        return JSON.stringify({ error: `unbekanntes Werkzeug "${name}"` });
    }
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
