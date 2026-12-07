import { beginRun } from '../agentStatus.js';
import { baseBody, newsBody, skyBody } from './specialists.js';
import { accountInfo } from '../auth.js';
import { renderSalutation } from '../salutations.js';
import { appTimezone } from '../timezone.js';
import { projectSnapshot, type ProjectSnapshot } from './ops.js';
import { mailConfig } from '../mail.js';
import { nextcloudConfig } from '../nextcloud.js';
import { readProfile } from '../profileStore.js';
import { readSettings } from '../settingsStore.js';
import { toolsPostLong } from '../tools.js';
import type { ToolDef } from '../ollama.js';
import type { StockCardItem, WeatherCardData } from '../types.js';

/**
 * Supervisor. Läuft komplett im Tools-Dienst (`tools/app/supervisor.py`); der Core liefert nur Ollama-Adresse, Modell,
 * Zeitzone, Standort, Himmelsschalter und – pro Anfrage, nie gespeichert – die Zugangsdaten für Nextcloud und Postfach.
 * Ohne `agents` plant das Modell selbst, welche Arbeiter es startet; mit `agents` laufen genau diese gleichzeitig.
 */

export interface SupervisorStep {
  agent: string;
  task: string;
  ok: boolean;
  error: string | null;
  seconds: number;
}

export interface SupervisorResult {
  answer: string;
  model: string;
  steps: SupervisorStep[];
  skipped: { agent: string; reason: string }[];
  /** Karten der Fachagenten; fehlt bei älteren Tools-Diensten. */
  cards?: { weather: WeatherCardData[]; stocks: StockCardItem[] };
}

/**
 * Längste Wartezeit auf den Tools-Dienst. Schlimmster Fall im Planen: 4 Modellaufrufe zu je 150 s plus 3 Runden Arbeiter
 * zu je 150 s = 1050 s, dazu Reserve. Die Grenzen stehen in `tools/app/supervisor.py` (`MAX_PLAN_ROUNDS`, `WORKER_TIMEOUT`).
 */
const SUPERVISOR_TIMEOUT_MS = 20 * 60 * 1000;

/** Arbeiter des Morning Briefings: alles, was ohne weiteren Auftrag etwas liefern kann. */
export const BRIEFING_AGENTS = ['warnings', 'calendar', 'planner', 'projects', 'mail', 'weather', 'astro', 'news'];

export const BRIEFING_GOAL = 'Morning Briefing für heute';

/** Form des Briefings; `order` beschreibt, welche Themen in welcher Reihenfolge kommen. */
const briefingStyle = (order: string) =>
  [
    'Schreibe ein Morning Briefing als gut lesbaren Fließtext in ganzen Sätzen, wie vorgelesen: keine Aufzählungen, keine Stichpunkte, keine Zwischenüberschriften.',
    'Gliedere in Absätze: Das Datum und jedes Thema stehen in einem eigenen Absatz, zwischen zwei Absätzen steht immer eine Leerzeile. Fasse nie zwei Themen in einem Absatz zusammen.',
    `Beginne mit einem Satz mit Wochentag und Datum. Schreibe weder Begrüßung noch Verabschiedung, beides wird automatisch ergänzt. Danach die Themen ${order}. Diese Reihenfolge ist verbindlich, auch wenn dir etwas anderes wichtiger erscheint.`,
    'Bei den Nachrichten bekommt jede Meldung einen eigenen kleinen Absatz mit zwei bis drei Sätzen zum Inhalt und der Quelle, nicht nur die Überschrift. Kürze diese Zusammenfassungen nicht weg.',
    'Lass Themen ohne Inhalt oder ohne verbundene Quelle weg. Keine Floskeln; ohne die Nachrichten höchstens etwa 200 Wörter.',
  ].join(' ');

export const BRIEFING_STYLE = briefingStyle(
  'in dieser Reihenfolge: Warnungen (nur wenn welche aktiv sind), Termine heute, Aufgaben, Projekte (nur Auffälliges: überfällig, bald fällig, stockend), Post (nur Absender und Betreff, höchstens fünf), Wetter, Himmel (nur Bemerkenswertes: Nordlicht-Alarm, besondere Mondlage, Raketenstarts), Nachrichten',
);

/** Setzt Begrüßung und Verabschiedung passend zur Tageszeit um den Text; fest im Code, damit sie nie fehlen. */
export function frameBriefing(text: string): string {
  const say = (kind: 'greeting' | 'farewell') =>
    renderSalutation({ kind, style: 'time', timezone: appTimezone(), name: accountInfo()?.displayName }).text;
  return [say('greeting'), text.trim(), say('farewell')].join('\n\n');
}

const TOPICS: Record<string, string> = {
  warnings: 'Warnungen', calendar: 'Termine', planner: 'Aufgaben', projects: 'Projekte', mail: 'Post',
  weather: 'Wetter', astro: 'Himmel', stocks: 'Aktien', news: 'Nachrichten',
};

/** Für ein Briefing aus Bausteinen: Reihenfolge der Ergebnisse, dazu der Wunsch aus „Briefing schreiben“. */
export const flowBriefingStyle = (agents: string[], wish: string) =>
  briefingStyle(`in dieser Reihenfolge: ${[...new Set(agents)].map((a) => TOPICS[a] ?? a).join(', ')}`) +
  (wish ? ` Zusätzlicher Wunsch: ${wish}` : '');

/** Läuft ein Ziel durch den Supervisor und meldet den Lauf für die Agenten-Ansicht an. */
export async function runSupervisor(goal: string, opts: { agents?: string[]; jobs?: { agent: string; task: string }[]; style?: string } = {}): Promise<SupervisorResult> {
  const done = beginRun('supervisor', goal);
  try {
    const s = readSettings();
    const profile = s.useProfile === false ? '' : readProfile().content.trim();
    const nextcloud = nextcloudConfig();
    const mail = mailConfig();
    // Projekte sind eine Momentaufnahme aus dem Core; ist der Planer nicht erreichbar, steht der Arbeiter einfach nicht zur Verfügung.
    const projects: ProjectSnapshot[] = await projectSnapshot().catch(() => []);
    const out = await toolsPostLong<SupervisorResult>(
      '/agents/supervisor',
      {
        ...baseBody('supervisor', goal), // enthält auch `query`, das der Tools-Dienst ignoriert
        ...skyBody(),
        ...newsBody(),
        goal,
        agents: opts.agents,
        jobs: opts.jobs,
        style: opts.style,
        profile: profile || undefined,
        nextcloud: nextcloud ?? undefined,
        mail: mail ?? undefined,
        projects: projects.length ? projects : undefined,
      },
      SUPERVISOR_TIMEOUT_MS,
    );
    done();
    return out;
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

/** Chat-Werkzeug: das Chat-Modell übergibt ein Ziel, das mehrere Quellen braucht, an den Supervisor. */
export const SUPERVISOR_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'ask_supervisor',
    description:
      'Für Aufträge, die mehrere Quellen brauchen und die der Supervisor selbstständig abarbeitet: Morning Briefing, Tagesüberblick, „was steht heute an“. ' +
      'Er startet Wetter, Astronomie, Warnungen, Termine, Aufgaben, Post und Nachrichten nach Bedarf und fasst alles zusammen. ' +
      'Für eine einzelne Frage zu nur einer Quelle stattdessen den passenden Fachagenten nutzen.',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Das Ziel in einem Satz, z. B. „Morning Briefing für heute“' },
        briefing: { type: 'boolean', description: 'true für das feste Morning Briefing (alle Quellen, feste Gliederung)' },
      },
      required: ['goal'],
    },
  },
};

/** Führt `ask_supervisor` aus. Gibt `undefined` zurück, wenn es ein anderes Werkzeug ist. */
export async function runSupervisorTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'ask_supervisor') return undefined;
  const goal = String(args.goal ?? '').trim();
  if (!goal) return JSON.stringify({ error: 'kein Ziel angegeben' });
  try {
    const r =
      args.briefing === true
        ? await runSupervisor(goal, { agents: BRIEFING_AGENTS, style: BRIEFING_STYLE })
        : await runSupervisor(goal);
    return JSON.stringify({ answer: args.briefing === true ? frameBriefing(r.answer) : r.answer, model: r.model, ran: r.steps.map((s) => ({ agent: s.agent, ok: s.ok })) });
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
