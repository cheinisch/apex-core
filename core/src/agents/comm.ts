import { beginRun } from '../agentStatus.js';
import { channelStatus, cleanChannels, cleanPriority, deliver, listNotifications } from '../comm.js';
import { toolsPostLong } from '../tools.js';
import type { ToolDef } from '../ollama.js';
import { baseBody } from './specialists.js';

/**
 * Comm, der Kommunikations-Agent. Läuft im Tools-Dienst (`tools/app/comm_agent.py`). Kanäle, Zugangsdaten und
 * Zustellung gehören dem Core (`comm.ts`); der Agent bekommt den Stand der Kanäle und die letzten Meldungen mit und
 * liefert Zustellaufträge als Vorschläge (`actions`) zurück. Der Core stellt zu, mit Rückfall auf die Web-Liste.
 */

const MAX_ACTIONS = 3;

interface Proposed {
  type?: string;
  channels?: unknown;
  title?: unknown;
  text?: unknown;
  priority?: unknown;
}

export interface Delivered {
  title: string;
  channels: string[];
  telegram: string | null;
  fallback: boolean;
  error: string | null;
}

export interface CommResult {
  answer: string;
  model: string;
  delivered: Delivered[];
}

export async function runCommAgent(request: string): Promise<CommResult> {
  const done = beginRun('comm', request);
  try {
    const recent = listNotifications({ limit: 20 }).items.map((n) => ({
      createdAt: n.createdAt,
      title: n.title,
      channels: n.channels,
      priority: n.priority,
      telegram: n.telegram,
      read: n.read,
    }));
    const out = await toolsPostLong<{ answer: string; model: string; actions?: Proposed[] }>(
      '/agents/comm',
      { ...baseBody('comm', request), channels: channelStatus(), recent },
      10 * 60 * 1000,
    );
    const delivered: Delivered[] = [];
    for (const a of (Array.isArray(out.actions) ? out.actions : []).slice(0, MAX_ACTIONS)) {
      if (a.type !== 'send') continue;
      try {
        const r = await deliver({
          title: String(a.title ?? ''),
          text: String(a.text ?? ''),
          priority: cleanPriority(a.priority),
          channels: cleanChannels(a.channels) ?? undefined,
          kind: 'agent',
        });
        delivered.push({ title: r.title, channels: r.channels, telegram: r.telegram, fallback: r.fallback, error: r.error });
      } catch (e) {
        delivered.push({ title: String(a.title ?? ''), channels: [], telegram: null, fallback: false, error: (e as Error).message });
      }
    }
    done();
    return { answer: out.answer, model: out.model, delivered };
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

/** Chat-Werkzeug: das Chat-Modell beauftragt den Kommunikations-Agenten. */
export const COMM_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'ask_comm_agent',
    description:
      'Kommunikations-Agent (Comm): verwaltet die Kanäle Telegram, Web-Oberfläche und App. Zeigt, welche Kanäle verbunden sind, ' +
      'und schickt auf ausdrücklichen Wunsch eine Meldung dorthin („schick mir das aufs Handy“). Nur aufrufen, wenn der Nutzer etwas verschicken lassen will oder nach den Kanälen fragt.',
    parameters: {
      type: 'object',
      properties: { request: { type: 'string', description: 'Auftrag oder Frage, bei Meldungen mit dem genauen Inhalt' } },
      required: ['request'],
    },
  },
};

export async function runCommTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'ask_comm_agent') return undefined;
  const request = String(args.request ?? '').trim();
  if (!request) return JSON.stringify({ error: 'kein Auftrag angegeben' });
  try {
    return JSON.stringify(await runCommAgent(request));
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
