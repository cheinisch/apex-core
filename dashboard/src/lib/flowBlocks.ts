import type { FlowEdge, TaskFlow } from './types';

/** Bausteine des Ablauf-Editors. Ausgeführt wird bisher nur das Briefing (`core/src/briefing_flow.rs`). */
export type Group = 'trigger' | 'condition' | 'action';

export interface FieldDef {
  key: string;
  label: string;
  kind: 'time' | 'text' | 'days' | 'agent';
}

export interface BlockDef {
  type: string;
  group: Group;
  name: string;
  hint: string;
  fields: FieldDef[];
}

export const GROUP_NAME: Record<Group, string> = {
  trigger: 'Auslöser',
  condition: 'Bedingung',
  action: 'Aktion',
};

export const GROUP_COLOR: Record<Group, string> = {
  trigger: '#4fd6ff',
  condition: '#fbbf24',
  action: '#a46bff',
};

export const WEEKDAYS: Array<[string, string]> = [
  ['monday', 'Mo'], ['tuesday', 'Di'], ['wednesday', 'Mi'], ['thursday', 'Do'],
  ['friday', 'Fr'], ['saturday', 'Sa'], ['sunday', 'So'],
];

export const AGENT_OPTIONS: Array<[string, string]> = [
  ['weather', 'Wetter'], ['astro', 'Astronomie & Weltraum'], ['warnings', 'Warnungen'], ['stocks', 'Aktien'], ['news', 'Nachrichten'],
  ['calendar', 'Termine (Nextcloud)'], ['planner', 'Aufgaben'], ['projects', 'Projekte'], ['mail', 'Post'],
];

export const BLOCKS: BlockDef[] = [
  { type: 'trigger.schedule', group: 'trigger', name: 'Zeitplan', hint: 'Zu einer Uhrzeit', fields: [{ key: 'time', label: 'Uhrzeit', kind: 'time' }] },
  { type: 'trigger.manual', group: 'trigger', name: 'Manuell', hint: 'Per Knopf starten', fields: [] },
  { type: 'condition.weekday', group: 'condition', name: 'Wochentage', hint: 'Ja/Nein-Verzweigung', fields: [{ key: 'days', label: 'Tage', kind: 'days' }] },
  { type: 'action.briefing', group: 'action', name: 'Briefing schreiben', hint: 'Fasst die verbundenen Bausteine zusammen', fields: [{ key: 'text', label: 'Zusatzwunsch', kind: 'text' }] },
  { type: 'action.app', group: 'action', name: 'An Android-App senden', hint: 'Meldung mit Push aufs Smartphone', fields: [] },
  { type: 'action.web', group: 'action', name: 'An Web-App senden', hint: 'Meldung in der Glocke der Weboberfläche', fields: [] },
  { type: 'action.telegram', group: 'action', name: 'Telegram senden', hint: 'Nachricht an den Bot-Chat', fields: [{ key: 'text', label: 'Nachricht', kind: 'text' }] },
  {
    type: 'action.agent',
    group: 'action',
    name: 'Agent fragen',
    hint: 'Antwort eines Fachagenten',
    fields: [
      { key: 'agent', label: 'Agent', kind: 'agent' },
      { key: 'question', label: 'Frage (leer = Standard)', kind: 'text' },
    ],
  },
];

export function blockOf(type: string): BlockDef | undefined {
  return BLOCKS.find((b) => b.type === type);
}

/** Startwerte für neue Bausteine. */
export function defaultConfig(type: string): Record<string, unknown> {
  switch (type) {
    case 'trigger.schedule': return { time: '08:00' };
    case 'condition.weekday': return { days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] };
    case 'action.telegram': return { text: '' };
    case 'action.agent': return { agent: 'weather', question: '' };
    default: return {};
  }
}

/** Vorlage für das Morgen-Briefing: alle Quellen führen in „Briefing schreiben“, Reihenfolge von oben nach unten; danach an Web- und Android-App. */
export function briefingTemplate(): TaskFlow {
  const sources = ['warnings', 'calendar', 'planner', 'projects', 'mail', 'weather', 'astro', 'news'];
  return {
    nodes: [
      ...sources.map((agent, i) => ({ id: `b-${agent}`, type: 'action.agent', x: 24, y: 16 + i * 74, config: { agent, question: '' } })),
      { id: 'b-write', type: 'action.briefing', x: 340, y: 275, config: { text: '' } },
      { id: 'b-web', type: 'action.web', x: 560, y: 230, config: {} },
      { id: 'b-app', type: 'action.app', x: 560, y: 320, config: {} },
    ],
    edges: [
      ...sources.map((agent) => ({ s: `b-${agent}`, t: 'b-write', h: 'default' as const })),
      { s: 'b-write', t: 'b-web', h: 'default' },
      { s: 'b-write', t: 'b-app', h: 'default' },
    ],
  };
}

/** Gibt es von `from` aus einen Weg nach `to`? Dient dazu, Kreise zu verhindern. */
export function reaches(edges: FlowEdge[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.s === id) stack.push(e.t);
  }
  return false;
}
