/**
 * Kleiner Client für den Aufgabenplaner im Python-Dienst (`/planner/*`). Eigene Datei, damit Projekte und
 * Chat-Werkzeuge ohne Umweg über `tools.ts` auskommen (keine Import-Schleifen).
 */

const TOOLS_URL = process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081';

export interface PlannerTask {
  id: string;
  title: string;
  due: string | null;
  done: boolean;
  updatedAt?: string;
}

/** Alle Planer-Aufgaben. Wirft, wenn der Tools-Dienst nicht antwortet. */
export async function plannerTasks(): Promise<PlannerTask[]> {
  const res = await fetch(`${TOOLS_URL}/planner/tasks`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`Aufgaben-Dienst antwortet mit ${res.status}`);
  return (await res.json()) as PlannerTask[];
}

/** Legt eine Aufgabe im Planer an; die Herkunft `agent` setzt der Core fest. */
export async function addPlannerTask(title: string, due: string | null = null): Promise<PlannerTask> {
  const res = await fetch(`${TOOLS_URL}/planner/tasks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, due, source: 'agent' }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Aufgabe konnte nicht angelegt werden (${res.status})`);
  return (await res.json()) as PlannerTask;
}
