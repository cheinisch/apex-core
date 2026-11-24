/**
 * Scheduler für den Aufgabenplaner: prüft im Hintergrund, welche Aufgaben fällig sind, und meldet sie einmal
 * über Telegram. Die Aufgaben selbst liegen im Python-Dienst (`/planner`); hier wird nur gelesen und
 * die Meldung mit `POST /planner/tasks/:id/notified` festgehalten.
 *
 * Ausgeführt wird der Ablauf einer Aufgabe noch nicht – gemeldet wird nur die Fälligkeit.
 * Ohne verbundenen Telegram-Bot bleibt die Aufgabe unmarkiert, damit sie nach dem Verbinden gemeldet wird.
 */
import { runDuePrices } from './priceWatch.js';
import { readSettings } from './settingsStore.js';
import { sendTelegram, telegramConfig } from './telegram.js';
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
 * Einmal durchlaufen: fällige Aufgaben über Telegram melden und markieren. Gibt die Zahl der Meldungen zurück.
 * Bei reiner Web-Anzeige passiert hier nichts; die Oberfläche markiert überfällige Aufgaben selbst.
 */
export async function runDueTasks(now = Date.now()): Promise<number> {
  const mode = notifyMode();
  if (mode === 'web' || !telegramConfig()) return 0;
  const tasks = await toolsGet<PlannerTask[]>('/planner/tasks');
  let sent = 0;
  for (const task of dueTasks(tasks, now)) {
    try {
      const origin = task.source === 'agent' ? ' (vom Agenten angelegt)' : '';
      await sendTelegram(`Fällig: ${task.title}${origin}`);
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
