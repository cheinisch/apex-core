import { Router } from 'express';
import { plannerTasks, type PlannerTask } from '../plannerClient.js';
import {
  cleanDescription,
  cleanName,
  cleanStatus,
  createProject,
  deleteProject,
  getProject,
  isSafeProjectId,
  linkTask,
  listProjects,
  progressOf,
  unlinkTask,
  updateProject,
  type Project,
  type ProjectSummary,
} from '../projectStore.js';

/** Projekte: Verwaltung in SQLite und YAML (siehe projectStore.ts), Fortschritt aus dem Planer. */
export const projectsRouter = Router();

async function plannerMap(): Promise<Map<string, PlannerTask>> {
  return new Map((await plannerTasks()).map((t) => [t.id, t]));
}

function withProgress(p: ProjectSummary, tasks: Map<string, PlannerTask>) {
  return { ...p, progress: progressOf(p.taskIds, tasks) };
}

function detail(p: Project, tasks: Map<string, PlannerTask>) {
  const linked = p.taskIds.map((id) => tasks.get(id)).filter((t): t is PlannerTask => !!t);
  return { ...withProgress(p, tasks), description: p.description, tasks: linked };
}

/** Fehler des Planers (Tools-Dienst nicht erreichbar) als 502, sonst als 500. */
function fail(res: { status: (n: number) => { json: (b: unknown) => void } }, e: unknown): void {
  res.status(502).json({ error: `Aufgaben-Dienst nicht erreichbar: ${(e as Error).message}` });
}

projectsRouter.get('/projects', async (_req, res) => {
  try {
    const tasks = await plannerMap();
    res.json(listProjects().map((p) => withProgress(p, tasks)));
  } catch (e) {
    fail(res, e);
  }
});

projectsRouter.post('/projects', async (req, res) => {
  const name = cleanName(req.body?.name);
  const description = cleanDescription(req.body?.description);
  const status = req.body?.status === undefined ? 'aktiv' : cleanStatus(req.body.status);
  if (!name) return res.status(400).json({ error: 'Name fehlt' });
  if (description === null) return res.status(400).json({ error: 'Beschreibung muss Text sein' });
  if (!status) return res.status(400).json({ error: 'Status ungültig (aktiv, pausiert oder abgeschlossen)' });
  const project = createProject({ name, description, status });
  try {
    res.status(201).json(detail(project, await plannerMap()));
  } catch (e) {
    fail(res, e);
  }
});

projectsRouter.get('/projects/:id', async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  try {
    res.json(detail(project, await plannerMap()));
  } catch (e) {
    fail(res, e);
  }
});

projectsRouter.patch('/projects/:id', async (req, res) => {
  const body = req.body ?? {};
  const patch: { name?: string; status?: ProjectSummary['status']; description?: string } = {};
  if ('name' in body) {
    const name = cleanName(body.name);
    if (!name) return res.status(400).json({ error: 'Name fehlt' });
    patch.name = name;
  }
  if ('description' in body) {
    const description = cleanDescription(body.description);
    if (description === null) return res.status(400).json({ error: 'Beschreibung muss Text sein' });
    patch.description = description;
  }
  if ('status' in body) {
    const status = cleanStatus(body.status);
    if (!status) return res.status(400).json({ error: 'Status ungültig (aktiv, pausiert oder abgeschlossen)' });
    patch.status = status;
  }
  const project = isSafeProjectId(req.params.id) ? updateProject(req.params.id, patch) : null;
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  try {
    res.json(detail(project, await plannerMap()));
  } catch (e) {
    fail(res, e);
  }
});

projectsRouter.delete('/projects/:id', (req, res) => {
  if (!deleteProject(req.params.id)) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  res.status(204).end();
});

/** Verknüpft eine bestehende Planer-Aufgabe. Die Aufgabe bleibt im Planer. */
projectsRouter.post('/projects/:id/tasks/:taskId', async (req, res) => {
  if (!getProject(req.params.id)) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  try {
    const tasks = await plannerMap();
    if (!tasks.has(req.params.taskId)) return res.status(404).json({ error: 'Aufgabe nicht gefunden' });
    linkTask(req.params.id, req.params.taskId);
    const project = getProject(req.params.id) as Project;
    res.json(detail(project, tasks));
  } catch (e) {
    fail(res, e);
  }
});

projectsRouter.delete('/projects/:id/tasks/:taskId', async (req, res) => {
  if (!getProject(req.params.id)) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  unlinkTask(req.params.id, req.params.taskId);
  try {
    const project = getProject(req.params.id) as Project;
    res.json(detail(project, await plannerMap()));
  } catch (e) {
    fail(res, e);
  }
});
