import { beginRun } from '../agentStatus.js';
import { addPlannerTask, plannerTasks } from '../plannerClient.js';
import { cleanName, cleanStatus, getProject, linkTask, listProjects, updateProject, type ProjectStatus } from '../projectStore.js';
import { toolsPostLong } from '../tools.js';
import type { ToolDef } from '../ollama.js';
import { baseBody } from './specialists.js';

/**
 * OPS, der Projektmanager-Agent. Läuft im Tools-Dienst (`tools/app/ops_agent.py`). Die Projekte liegen im Core; er gibt
 * pro Anfrage eine Momentaufnahme mit (Projekte samt ihren Planer-Aufgaben). Der Agent liest nur und liefert Änderungen
 * als Vorschläge (`actions`) zurück. Der Core prüft sie und führt sie aus. Gelöscht wird nichts.
 */

const MAX_PROJECTS = 50;
const MAX_ACTIONS = 5;

export interface ProjectSnapshot {
  id: string;
  name: string;
  status: ProjectStatus;
  description: string;
  updatedAt: string;
  tasks: { id: string; title: string; due: string | null; done: boolean; updatedAt: string | null }[];
}

/** Projekte mit Beschreibung und ihren Planer-Aufgaben, neueste zuerst. Wirft, wenn der Planer nicht antwortet. */
export async function projectSnapshot(): Promise<ProjectSnapshot[]> {
  const tasks = new Map((await plannerTasks()).map((t) => [t.id, t]));
  const out: ProjectSnapshot[] = [];
  for (const summary of listProjects().slice(0, MAX_PROJECTS)) {
    const p = getProject(summary.id);
    if (!p) continue;
    out.push({
      id: p.id,
      name: p.name,
      status: p.status,
      description: p.description,
      updatedAt: p.updatedAt,
      tasks: p.taskIds
        .map((id) => tasks.get(id))
        .filter((t): t is NonNullable<typeof t> => !!t)
        .slice(0, 100)
        .map((t) => ({ id: t.id, title: t.title.slice(0, 400), due: t.due, done: t.done, updatedAt: t.updatedAt || null })),
    });
  }
  return out;
}

interface Proposed {
  type?: string;
  projectId?: string;
  title?: string;
  due?: string | null;
  status?: string;
}

export interface OpsAction {
  type: 'add_task' | 'set_status';
  ok: boolean;
  detail: string;
}

/** Prüft und führt die Vorschläge des Agenten aus. Fehlgeschlagenes wird gemeldet, bricht die übrigen nicht ab. */
async function execute(proposed: Proposed[]): Promise<OpsAction[]> {
  const results: OpsAction[] = [];
  for (const a of proposed.slice(0, MAX_ACTIONS)) {
    const project = typeof a.projectId === 'string' ? getProject(a.projectId) : null;
    try {
      if (!project) throw new Error('Projekt nicht gefunden');
      if (a.type === 'add_task') {
        const title = cleanName(a.title);
        if (!title) throw new Error('Titel fehlt');
        if (project.status === 'abgeschlossen') throw new Error('Projekt ist abgeschlossen');
        const due = typeof a.due === 'string' && a.due && !Number.isNaN(Date.parse(a.due)) ? a.due : null;
        const task = await addPlannerTask(title.slice(0, 300), due);
        linkTask(project.id, task.id);
        results.push({ type: 'add_task', ok: true, detail: `Aufgabe „${title}“ in „${project.name}“ angelegt${due ? ` (fällig ${due})` : ''}` });
      } else if (a.type === 'set_status') {
        const status = cleanStatus(a.status);
        if (!status) throw new Error('Status ungültig');
        updateProject(project.id, { status });
        results.push({ type: 'set_status', ok: true, detail: `Status von „${project.name}“ ist jetzt ${status}` });
      } else {
        throw new Error('unbekannte Aktion');
      }
    } catch (e) {
      results.push({ type: a.type === 'set_status' ? 'set_status' : 'add_task', ok: false, detail: (e as Error).message });
    }
  }
  return results;
}

export interface OpsResult {
  answer: string;
  model: string;
  actions: OpsAction[];
}

export async function runOpsAgent(question: string): Promise<OpsResult> {
  const done = beginRun('ops', question);
  try {
    const projects = await projectSnapshot();
    const out = await toolsPostLong<{ answer: string; model: string; actions?: Proposed[] }>(
      '/agents/ops',
      { ...baseBody('ops', question), projects },
      10 * 60 * 1000,
    );
    const actions = await execute(Array.isArray(out.actions) ? out.actions : []);
    done();
    return { answer: out.answer, model: out.model, actions };
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

/** Chat-Werkzeug: das Chat-Modell fragt den Projektmanager. */
export const OPS_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'ask_ops_agent',
    description:
      'Projektmanager (OPS) für die angelegten Projekte: Stand und Fortschritt, überfällige oder stockende Projekte, nächste Schritte; ' +
      'legt auf Wunsch Aufgaben in einem Projekt an oder ändert den Status. Nur aufrufen, wenn der Nutzer nach Projekten fragt.',
    parameters: {
      type: 'object',
      properties: { question: { type: 'string', description: 'Frage oder Auftrag zu den Projekten, möglichst genau' } },
      required: ['question'],
    },
  },
};

export async function runOpsTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'ask_ops_agent') return undefined;
  const question = String(args.question ?? '').trim();
  if (!question) return JSON.stringify({ error: 'keine Frage angegeben' });
  try {
    return JSON.stringify(await runOpsAgent(question));
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
