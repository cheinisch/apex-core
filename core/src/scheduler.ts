/**
 * Scheduler für den Aufgabenplaner: prüft im Hintergrund, welche Aufgaben fällig sind, und meldet sie einmal
 * (Browser und Smartphone immer, Telegram nach Einstellung). Die Aufgaben selbst liegen im Python-Dienst (`/planner`); hier wird nur gelesen und
 * die Meldung mit `POST /planner/tasks/:id/notified` festgehalten.
 *
 * Aufgaben mit `action: briefing` erstellen statt der Meldung das Morgen-Briefing. Wiederkehrende Aufgaben (`repeat`)
 * rücken danach auf den nächsten Termin. Ausgeführt wird der Ablauf (`flow`) nur beim Briefing (briefingFlow.ts).
 */
import { runBriefing } from './briefing.js';
import { deliver, type Channel } from './comm.js';
import { runDuePrices } from './priceWatch.js';
import { readSettings } from './settingsStore.js';
import type { TaskFlow } from './types.js';
import { trackTask } from './taskRuns.js';
import { appTimezone } from './timezone.js';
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
  repeat?: object | null;
  action?: 'remind' | 'briefing';
  flow?: TaskFlow;
}

/** So lange nach dem Termin wird ein verpasstes Briefing (Core war aus) noch nachgeholt. */
const BRIEFING_CATCH_UP_MS = 2 * 60 * 60 * 1000;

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
    const id = encodeURIComponent(task.id);
    // Nach der Meldung: wiederkehrende Aufgaben auf den nächsten Termin setzen, andere als gemeldet merken
    const finish = () =>
      task.repeat
        ? toolsPost(`/planner/tasks/${id}/advance`, { timezone: appTimezone() })
        : toolsPost(`/planner/tasks/${id}/notified`, {});
    if (task.action === 'briefing') {
      // Zuerst weiterrücken: Das Briefing dauert Minuten, darf weder doppelt laufen noch andere Meldungen aufhalten
      await finish();
      if (now - Date.parse(task.due ?? '') <= BRIEFING_CATCH_UP_MS) {
        void trackTask(task.title, () => runBriefing(task.title, task.flow)).catch((err) => console.warn(`Briefing fehlgeschlagen: ${(err as Error).message}`));
        sent += 1;
      }
      continue;
    }
    try {
      const origin = task.source === 'agent' ? ' (vom Agenten angelegt)' : '';
      const channels: Channel[] = telegram ? ['telegram', 'web', 'app'] : ['web', 'app'];
      await deliver({ title: 'Aufgabe fällig', text: `${task.title}${origin}`, channels, kind: 'task' });
    } catch (err) {
      console.warn(`Meldung für Aufgabe ${task.id} fehlgeschlagen: ${(err as Error).message}`);
      continue;
    }
    await finish();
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
