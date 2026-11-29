/**
 * Laufstatus der Agenten im Core. Jeder Lauf meldet sich beim Start an (`beginRun`) und beim Ende ab.
 * Daraus entstehen `running` (gerade ein Lauf), `error` (letzter Lauf fehlgeschlagen) oder `idle`.
 * Der Laufstatus liegt nur im Speicher: nach einem Neustart des Cores beginnt die Anzeige neu, wie die laufenden Jobs.
 * Jeder beendete Lauf wird zusätzlich als Spur in SQLite festgehalten (traceStore.ts, `GET /activity`).
 */

import { settingsModel } from './ollama.js';
import { readSettings } from './settingsStore.js';
import { recordTrace } from './traceStore.js';

export type AgentId = 'orchestrator' | 'research' | 'code' | 'weather' | 'astro' | 'warnings' | 'stocks' | 'news' | 'memory' | 'calendar' | 'route' | 'supervisor' | 'ops' | 'comm' | 'price';
export type AgentStatus = 'running' | 'idle' | 'error';

export interface AgentRun {
  at: string;
  task: string;
  ok: boolean;
  error?: string;
}

export interface AgentInfo {
  id: AgentId;
  name: string;
  role: string;
  status: AgentStatus;
  task?: string;
  /** Beginn des laufenden Laufs (ISO), nur bei `running`; bei parallelen Läufen der des ältesten. */
  startedAt?: string;
  model: string;
  lastRun: AgentRun | null;
}

const DEFS: { id: AgentId; name: string; role: string }[] = [
  { id: 'orchestrator', name: 'Orchestrator', role: 'Beantwortet Fragen im Chat und nutzt Werkzeuge' },
  { id: 'supervisor', name: 'Supervisor', role: 'Startet Agenten und Datenquellen selbstständig für ein Ziel (z. B. Morning Briefing) und fasst die Ergebnisse zusammen' },
  { id: 'ops', name: 'OPS', role: 'Projektmanager: Stand, überfällige und stockende Projekte, legt auf Wunsch Aufgaben an und ändert den Status' },
  { id: 'comm', name: 'Comm', role: 'Kommunikation: verwaltet und nutzt die Kanäle Telegram, Web-Oberfläche und App' },
  { id: 'price', name: 'Preise', role: 'Sucht Preise im Web und beobachtet Artikel samt Preisverlauf, meldet Zielpreise' },
  { id: 'research', name: 'Recherche', role: 'Websuche über Vane, Zusammenfassung mit Quellen' },
  { id: 'code', name: 'Programmierer', role: 'Schreibt Code zu einer Aufgabe, ohne ihn auszuführen' },
  { id: 'weather', name: 'Wetter', role: 'Wetter: aktuelle Lage und Vorhersage für einen Ort' },
  { id: 'astro', name: 'Astronomie & Weltraum', role: 'Himmel, Weltraum und Tierkreis: Nordlicht, Mond (Phasen, Entfernung, Abstand zu Planeten und Sternen), Planeten, Meteore, Raketenstarts, Planetenstände, Aspekte, Mondzeichen' },
  { id: 'warnings', name: 'Warnungen', role: 'DWD-Wetterwarnungen und Bevölkerungsschutz (MoWaS/NINA)' },
  { id: 'stocks', name: 'Aktien', role: 'Aktienkurse (Stooq)' },
  { id: 'news', name: 'Nachrichten', role: 'Meldungen aus RSS- und Atom-Feeds' },
  { id: 'calendar', name: 'Termine, Aufgaben & Notizen', role: 'Nextcloud-Termine, -Aufgaben und -Notizen abrufen, anlegen, ergänzen und erledigen' },
  { id: 'route', name: 'Routen', role: 'Strecke und Fahrzeit mit dem Auto zwischen zwei Orten (OSRM)' },
  { id: 'memory', name: 'Gedächtnis', role: 'Prüft Gespräche auf Wichtiges und speichert es in der Wissen-Ansicht' },
];

/** Anzeigename eines Agenten (für die Aktivitätsliste); unbekannte IDs bleiben unverändert. */
export const agentName = (id: string): string => DEFS.find((d) => d.id === id)?.name ?? id;

const running = new Map<AgentId, { count: number; task: string; since: number }>();
const last = new Map<AgentId, AgentRun>();

/** Meldet einen Lauf an. Die zurückgegebene Funktion meldet ihn ab; ein Fehlertext markiert ihn als fehlgeschlagen. */
export function beginRun(id: AgentId, task: string): (error?: string) => void {
  const cur = running.get(id);
  const startedAt = Date.now();
  running.set(id, { count: (cur?.count ?? 0) + 1, task, since: cur?.since ?? startedAt });
  let finished = false;
  return (error?: string) => {
    if (finished) return;
    finished = true;
    try {
      recordTrace({ agent: id, task, model: agentModel(id) || null, startedAt, durationMs: Date.now() - startedAt, ok: !error, error });
    } catch (err) {
      console.warn(`Spur nicht gespeichert: ${(err as Error).message}`); // Die Spur darf nie einen Lauf stören.
    }
    const c = running.get(id);
    if (c && c.count > 1) running.set(id, { ...c, count: c.count - 1 });
    else running.delete(id);
    last.set(id, { at: new Date().toISOString(), task, ok: !error, ...(error ? { error } : {}) });
  };
}

/**
 * Modell eines Agenten. Hintergrund-Agenten können ein eigenes Modell haben (`agentModels` in den
 * Einstellungen); ohne Eintrag gilt das Chat-Modell. Der Orchestrator nutzt immer das Chat-Modell.
 */
export function agentModel(id: AgentId): string {
  if (id === 'orchestrator') return settingsModel();
  const cfg = readSettings().agentModels;
  const own = cfg && typeof cfg === 'object' ? (cfg as Record<string, unknown>)[id] : undefined;
  return typeof own === 'string' && own.trim() ? own.trim() : settingsModel();
}

export function listAgents(): AgentInfo[] {
  return DEFS.map((d) => {
    const r = running.get(d.id);
    const lastRun = last.get(d.id) ?? null;
    const status: AgentStatus = r ? 'running' : lastRun && !lastRun.ok ? 'error' : 'idle';
    return {
      ...d,
      status,
      ...(r ? { task: r.task, startedAt: new Date(r.since).toISOString() } : {}),
      model: agentModel(d.id),
      lastRun,
    };
  });
}
