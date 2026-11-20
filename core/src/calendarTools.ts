import type { ToolDef } from './ollama.js';
import { completeTask, createEvent, createTask, listEvents, listTasks, nextcloudConfig } from './nextcloud.js';

/** Werkzeuge des Termin- und Aufgaben-Agenten (Nextcloud über CalDAV, Ausführung im Python-Dienst). */
export const CALENDAR_TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_events',
      description: 'Termine aus allen Nextcloud-Kalendern in einem Zeitraum abrufen. Ohne Angaben: die nächsten 14 Tage.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'Beginn, ISO-Format, z. B. 2026-11-21T00:00 (Ortszeit laut Einstellung Zeitzone)' },
          to: { type: 'string', description: 'Ende, ISO-Format' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_event',
      description: 'Einen Termin in Nextcloud anlegen. Titel und Startzeit sind Pflicht.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Titel des Termins' },
          start: { type: 'string', description: 'Beginn, ISO-Format (Ortszeit laut Einstellung Zeitzone)' },
          end: { type: 'string', description: 'Ende, ISO-Format; Vorgabe eine Stunde nach Beginn' },
          all_day: { type: 'boolean', description: 'Ganztägiger Termin' },
          location: { type: 'string', description: 'Ort (optional)' },
        },
        required: ['title', 'start'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_tasks',
      description: 'Offene Aufgaben aus Nextcloud abrufen, nach Fälligkeit sortiert.',
      parameters: {
        type: 'object',
        properties: { include_done: { type: 'boolean', description: 'Auch erledigte Aufgaben zeigen' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Eine Aufgabe in Nextcloud anlegen. Titel ist Pflicht, Fälligkeit optional.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Titel der Aufgabe' },
          due: { type: 'string', description: 'Fällig am, ISO-Format (Ortszeit laut Einstellung Zeitzone), optional' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description: 'Eine Aufgabe als erledigt markieren. Die uid stammt aus list_tasks.',
      parameters: {
        type: 'object',
        properties: { uid: { type: 'string', description: 'uid der Aufgabe aus list_tasks' } },
        required: ['uid'],
      },
    },
  },
];

const CALENDAR_NAMES = new Set(CALENDAR_TOOLS.map((t) => t.function.name));

/** Führt ein Termin-/Aufgaben-Werkzeug aus. Gibt `undefined` zurück, wenn es keins davon ist. */
export async function runCalendarTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  if (!CALENDAR_NAMES.has(name)) return undefined;
  if (!nextcloudConfig()) return JSON.stringify({ error: 'Nextcloud ist nicht verbunden – bitte in den Einstellungen unter Dienste eintragen.' });
  try {
    return JSON.stringify(await dispatch(name, args));
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Zeiten gehen unverändert an den Python-Dienst; dort gelten Standardwerte und die Zeitzone. */
async function dispatch(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'list_events':
      return listEvents({ from: str(args.from) || undefined, to: str(args.to) || undefined });
    case 'create_event': {
      const title = str(args.title);
      const start = str(args.start);
      if (!title || !start) return { error: 'Titel und Startzeit sind erforderlich' };
      return createEvent({
        title,
        start,
        end: str(args.end) || undefined,
        allDay: args.all_day === true,
        location: str(args.location) || undefined,
      });
    }
    case 'list_tasks':
      return listTasks(args.include_done === true);
    case 'create_task': {
      const title = str(args.title);
      if (!title) return { error: 'Titel ist erforderlich' };
      return createTask({ title, due: str(args.due) || undefined });
    }
    case 'complete_task': {
      const uid = str(args.uid);
      if (!uid) return { error: 'uid ist erforderlich' };
      return completeTask(uid);
    }
  }
  return { error: 'unbekanntes Werkzeug' };
}
