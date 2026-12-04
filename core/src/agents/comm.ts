import { beginRun } from '../agentStatus.js';
import { channelStatus, cleanChannels, cleanPriority, deliver, listNotifications } from '../comm.js';
import type { PushResult } from '../push.js';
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
  text: string;
  channels: string[];
  telegram: string | null;
  fallback: boolean;
  error: string | null;
  push: PushResult | null;
}

export interface CommResult {
  answer: string;
  model: string;
  delivered: Delivered[];
}

const CHANNEL_NAMES: Record<string, string> = { web: 'Web-Oberfläche', app: 'App', telegram: 'Telegram' };

function report(d: Delivered): string {
  if (!d.channels.length) return `„${d.title}“ wurde nicht gesendet: ${d.error ?? 'unbekannter Fehler'}.`;
  const parts = [`„${d.title}“ steht in der Meldungsliste (${d.channels.map((c) => CHANNEL_NAMES[c] ?? c).join(', ')}).`];
  if (d.telegram && d.telegram !== 'sent') parts.push(`Telegram fehlgeschlagen: ${d.error ?? d.telegram}.`);
  const p = d.push;
  if (p) {
    if (p.sent > 0) parts.push(`Push ans Handy an Firebase übergeben (${p.sent} Gerät${p.sent === 1 ? '' : 'e'}).`);
    if (p.skipped || p.failed > 0) parts.push(`Push nicht zugestellt: ${p.skipped ?? p.error ?? 'unbekannter Fehler'}.`);
  } else if (d.channels.includes('app')) {
    parts.push('Wegen niedriger Priorität ging kein Push ans Handy.');
  }
  return parts.join(' ');
}

export async function runCommAgent(request: string, conversationId?: string): Promise<CommResult> {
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
    const out = await toolsPostLong<{ answer: string; model: string; actions?: Proposed[]; calls?: string[] }>(
      '/agents/comm',
      { ...baseBody('comm', request), channels: channelStatus(), recent },
      10 * 60 * 1000,
    );
    console.log(`[comm] Werkzeugaufrufe: ${out.calls?.join(' | ') || 'keine'}`);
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
          conversationId,
        });
        delivered.push({ title: r.title, text: r.text, channels: r.channels, telegram: r.telegram, fallback: r.fallback, error: r.error, push: r.push });
      } catch (e) {
        delivered.push({ title: String(a.title ?? ''), text: String(a.text ?? ''), channels: [], telegram: null, fallback: false, error: (e as Error).message, push: null });
      }
    }
    done();
    // Gibt es Zustellaufträge, stammt die Bestätigung aus dem echten Ergebnis, nicht vom Modell.
    const answer = delivered.length ? delivered.map(report).join(' ') : out.answer;
    return { answer, model: out.model, delivered };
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

/** `sent` sammelt die zugestellten Meldungen, damit der Chat sie selbst anzeigen kann. */
export async function runCommTool(name: string, args: Record<string, unknown>, conversationId: string, sent: Delivered[]): Promise<string | undefined> {
  if (name !== 'ask_comm_agent') return undefined;
  const request = String(args.request ?? '').trim();
  if (!request) return JSON.stringify({ error: 'kein Auftrag angegeben' });
  try {
    const result = await runCommAgent(request, conversationId);
    sent.push(...result.delivered.filter((d) => d.channels.length > 0));
    return JSON.stringify(result);
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
