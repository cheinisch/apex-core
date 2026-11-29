/**
 * Scheduler für den Aufgabenplaner: prüft im Hintergrund, welche Aufgaben fällig sind, und meldet sie einmal
 * (Browser und Smartphone immer, Telegram nach Einstellung). Die Aufgaben selbst liegen im Python-Dienst (`/planner`); hier wird nur gelesen und
 * die Meldung mit `POST /planner/tasks/:id/notified` festgehalten.
 *
 * Ausgeführt wird der Ablauf einer Aufgabe noch nicht – gemeldet wird nur die Fälligkeit.
 */
import { deliver, type Channel } from './comm.js';
import { runDuePrices } from './priceWatch.js';
import { readSettings } from './settingsStore.js';
import { telegramConfig } from './telegram.js';
import { toolsGet, toolsPost } from './tools.js';

/** Wo fällige Aufgaben angezeigt werden: Telegram, Web-Oberfläche oder beides (Einstellung `taskNotify`). */
export type NotifyMode = 'telegram' | 'web' | 'both';

export function notifyMode(): NotifyMode {
  const v = readSettings().taskNotify;
  return v === 'web' || v === 'both' ? v : 'telegram';
}

interface PlannerTask {
  id: string;
  title: string;
  due: string | null;
  done: boolean;
  notifiedAt: string | null;
  source: 'manual' | 'agent';
}

const INTERVAL_MS = 60_000;
let running = false;

/** Fällige, offene und noch nicht gemeldete Aufgaben, älteste zuerst. */
export function dueTasks(tasks: PlannerTask[], now: number): PlannerTask[] {
  return tasks
    .filter((t) => !t.done && !t.notifiedAt && t.due !== null && Date.parse(t.due) <= now)
    .sort((a, b) => Date.parse(a.due ?? '') - Date.parse(b.due ?? ''));
}

/**
 * Einmal durchlaufen: fällige Aufgaben melden und markieren. Gemeldet wird immer an Browser und Smartphone (Web-Liste
 * und App-Push, siehe `comm.ts`), zusätzlich über Telegram, wenn `taskNotify` das vorsieht und der Bot verbunden ist.
 * Gibt die Zahl der Meldungen zurück.
 */
export async function runDueTasks(now = Date.now()): Promise<number> {
  const telegram = notifyMode() !== 'web' && !!telegramConfig();
  const tasks = await toolsGet<PlannerTask[]>('/planner/tasks');
  let sent = 0;
  for (const task of dueTasks(tasks, now)) {
    try {
      const origin = task.source === 'agent' ? ' (vom Agenten angelegt)' : '';
      const channels: Channel[] = telegram ? ['telegram', 'web', 'app'] : ['web', 'app'];
      await deliver({ title: 'Aufgabe fällig', text: `${task.title}${origin}`, channels, kind: 'task' });
    } catch (err) {
      console.warn(`Meldung für Aufgabe ${task.id} fehlgeschlagen: ${(err as Error).message}`);
      continue;
    }
    await toolsPost(`/planner/tasks/${encodeURIComponent(task.id)}/notified`, {});
    sent += 1;
  }
  return sent;
}

/** Startet den Hintergrundlauf: 20 s nach dem Start, danach jede Minute. Überlappende Läufe werden übersprungen. */
export function startScheduler(): void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runDueTasks();
    } catch (err) {
      // Dienst nicht erreichbar oder Fehler – beim nächsten Durchlauf erneut versuchen
      console.warn(`Scheduler: ${(err as Error).message}`);
    }
    try {
      await runDuePrices();
    } catch (err) {
      console.warn(`Scheduler (Preise): ${(err as Error).message}`);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 20_000);
  setInterval(() => void tick(), INTERVAL_MS);
}
