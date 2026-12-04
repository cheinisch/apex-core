import type { TaskFlow } from './types.js';

/*
 * Liest aus dem Ablauf einer Aufgabe, woraus das Briefing besteht: Jeder Baustein „Agent fragen“, der in
 * „Briefing schreiben“ führt, ist eine Quelle (Reihenfolge von oben nach unten). Hängt hinter „Briefing schreiben“
 * ein „Telegram senden“, geht das Briefing auch dorthin.
 */

export interface BriefingPlan {
  jobs: { agent: string; task: string }[];
  /** Zusatzwunsch zur Form des Textes. */
  wish: string;
  telegram: boolean;
}

/** `null`, wenn der Ablauf keinen Baustein „Briefing schreiben“ hat (dann gilt das Standard-Briefing). */
export function briefingPlan(flow: TaskFlow | undefined): BriefingPlan | null {
  const nodes = flow?.nodes ?? [];
  const edges = flow?.edges ?? [];
  const write = nodes.find((n) => n.type === 'action.briefing');
  if (!write) return null;

  /** Alle Bausteine, die von `start` aus rückwärts (`up`) bzw. vorwärts erreichbar sind. */
  const walk = (start: string, up: boolean): Set<string> => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const id = stack.pop()!;
      for (const e of edges) {
        const next = up ? (e.t === id ? e.s : null) : e.s === id ? e.t : null;
        if (next && !seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return seen;
  };

  const before = walk(write.id, true);
  const after = walk(write.id, false);
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    jobs: nodes
      .filter((n) => n.type === 'action.agent' && before.has(n.id))
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((n) => ({ agent: text(n.config.agent) || 'weather', task: text(n.config.question).slice(0, 1000) })),
    wish: text(write.config.text).slice(0, 300),
    telegram: nodes.some((n) => n.type === 'action.telegram' && after.has(n.id)),
  };
}
