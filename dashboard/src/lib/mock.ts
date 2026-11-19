import type { ActivityEvent, Agent, Memory, SystemInfo, Task, Weather } from './types';

export const agents: Agent[] = [
  { id: 'orchestrator', name: 'Orchestrator', role: 'Plant und verteilt Aufgaben', status: 'running', task: 'Tagesplanung', model: 'lokal' },
  { id: 'research', name: 'Recherche', role: 'Websuche und Zusammenfassung', status: 'running', task: 'Lieferanten vergleichen', model: 'online' },
  { id: 'mail', name: 'Postfach', role: 'E-Mails sichten und sortieren', status: 'idle', model: 'lokal' },
  { id: 'home', name: 'Haus', role: 'Home Assistant steuern', status: 'waiting', task: 'Wartet auf Freigabe', model: 'lokal' },
  { id: 'memory', name: 'Gedächtnis', role: 'Wissen speichern und abrufen', status: 'idle', model: 'lokal' },
];

export const tasks: Task[] = [
  { id: 't1', time: '19:30', title: 'Feuerwehr', meta: 'Termin · Privat', done: false },
  { id: 't2', title: 'Backup des NAS prüfen', meta: 'Agent · Haus', done: true },
];

export const activity: ActivityEvent[] = [
  { id: 'a1', agent: 'Recherche', tool: 'web.search', detail: 'Preisliste Lieferant', durationMs: 2300, ok: true },
  { id: 'a2', agent: 'Postfach', tool: 'mail.search', detail: 'ungelesene Threads', durationMs: 1200, ok: true },
  { id: 'a3', agent: 'Recherche', tool: 'web.fetch', detail: 'Produktseite', durationMs: 1800, ok: true },
  { id: 'a4', agent: 'Haus', tool: 'ha.call', detail: 'Licht Wohnzimmer', durationMs: 400, ok: false },
];

export function system(): SystemInfo {
  return {
    host: 'apex-node',
    cpu: Math.round(18 + Math.random() * 20),
    ram: Math.round(55 + Math.random() * 10),
    model: 'lokal',
    services: [
      { name: 'Core', value: 'online', ok: true },
      { name: 'Modell', value: 'lokal', ok: true },
      { name: 'E-Mail', value: '0 neu', ok: true },
      { name: 'Sprache', value: 'wartet', ok: false },
    ],
  };
}

export const weather: Weather = { tempC: 10, place: 'Demo', summary: 'Leichter Regen' };

/** Demo-Erinnerungen, solange kein Core erreichbar ist. Änderungen gelten nur für diese Sitzung. */
export const memories: Memory[] = [
  {
    id: 'mem-1',
    title: 'Bevorzugtes Dashboard-Design',
    content: 'Dunkel und ruhig, Cyan mit Violett-Akzent. Lieber weglassen als überladen.',
    tags: ['design', 'apex'],
    source: 'manual',
    createdAt: new Date(Date.now() - 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
  },
];
