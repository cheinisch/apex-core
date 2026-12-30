import type { ActivityEvent, Agent, Memory, NotificationList, Project, SystemInfo, Task, TelegramStatus, PushStatus, Weather, NewsFeed, McpServer } from './types';

export const agents: Agent[] = [
  { id: 'orchestrator', name: 'Orchestrator', role: 'Beantwortet Fragen im Chat und nutzt Werkzeuge', status: 'idle', model: '', lastRun: null },
  { id: 'supervisor', name: 'Supervisor', role: 'Startet Agenten und Datenquellen selbstständig für ein Ziel (z. B. Morning Briefing) und fasst die Ergebnisse zusammen', status: 'idle', model: '', lastRun: null },
  { id: 'ops', name: 'OPS', role: 'Projektmanager: Stand, überfällige und stockende Projekte, legt auf Wunsch Aufgaben an und ändert den Status', status: 'idle', model: '', lastRun: null },
  { id: 'comm', name: 'Comm', role: 'Kommunikation: verwaltet und nutzt die Kanäle Telegram, Web-Oberfläche und App', status: 'idle', model: '', lastRun: null },
  { id: 'price', name: 'Preise', role: 'Sucht Preise im Web und beobachtet Artikel samt Preisverlauf, meldet Zielpreise', status: 'idle', model: '', lastRun: null },
  { id: 'research', name: 'Recherche', role: 'Websuche, Zusammenfassung mit Quellen', status: 'idle', model: '', lastRun: null },
  { id: 'weather', name: 'Wetter', role: 'Wetter: aktuelle Lage und Vorhersage für einen Ort', status: 'idle', model: '', lastRun: null },
  { id: 'astro', name: 'Astronomie & Weltraum', role: 'Himmel, Weltraum und Tierkreis: Nordlicht, Mond (Phasen, Entfernung, Abstand zu Planeten und Sternen), Planeten, Meteore, Raketenstarts, Planetenstände, Aspekte, Mondzeichen', status: 'idle', model: '', lastRun: null },
  { id: 'warnings', name: 'Warnungen', role: 'DWD-Wetterwarnungen und Bevölkerungsschutz (MoWaS/NINA)', status: 'idle', model: '', lastRun: null },
  { id: 'stocks', name: 'Aktien', role: 'Aktienkurse (Stooq)', status: 'idle', model: '', lastRun: null },
  { id: 'news', name: 'Nachrichten', role: 'Meldungen aus RSS- und Atom-Feeds', status: 'idle', model: '', lastRun: null },
];

export const notifications: NotificationList = { items: [], unread: 0 };

export const telegram: TelegramStatus = { configured: false, chatId: null, botName: null };
export const push: PushStatus = { configured: false, keyMissing: false, projectId: null, clientEmail: null, devices: 0 };

const today = new Date();
today.setHours(19, 30, 0, 0);
const iso = new Date().toISOString();

export const tasks: Task[] = [
  { id: 't1', title: 'Feuerwehr', details: '', due: today.toISOString(), done: false, flow: { nodes: [], edges: [] }, createdAt: iso, updatedAt: iso },
  { id: 't2', title: 'Backup des NAS prüfen', details: '', due: null, done: true, flow: { nodes: [], edges: [] }, createdAt: iso, updatedAt: iso },
];

export const projects: Project[] = [
  {
    id: 'p1',
    name: 'Umbau Werkstatt',
    status: 'aktiv',
    taskIds: ['t2'],
    progress: { done: 1, total: 1 },
    description: 'Regal und Stromanschluss',
    tasks: [tasks[1]],
    createdAt: iso,
    updatedAt: iso,
  },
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

export const mcpServers: McpServer[] = [];

export const newsFeeds: NewsFeed[] = [
  { id: 'demo-1', name: 'Tagesschau', url: 'https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'demo-2', name: 'heise online', url: 'https://www.heise.de/rss/heise-atom.xml', active: true, createdAt: '2026-01-01T00:00:00.000Z' },
];
