/**
 * Gerade laufende Aufgaben (Briefing, geplante Aufträge) für die Anzeige im Dashboard. Nur im Speicher: Ein Neustart
 * des Cores bricht die Läufe ohnehin ab.
 */
import { randomUUID } from 'node:crypto';
import type { TaskRun } from './types.js';

const runs = new Map<string, TaskRun>();

export async function trackTask<T>(title: string, work: () => Promise<T>): Promise<T> {
  const id = randomUUID();
  runs.set(id, { id, title: title.slice(0, 200), startedAt: new Date().toISOString() });
  try {
    return await work();
  } finally {
    runs.delete(id);
  }
}

export const runningTasks = (): TaskRun[] => [...runs.values()];
