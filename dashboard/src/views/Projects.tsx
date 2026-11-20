import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Project, ProjectStatus, Task } from '../lib/types';

const STATUS_LABEL: Record<ProjectStatus, string> = { aktiv: 'Aktiv', pausiert: 'Pausiert', abgeschlossen: 'Abgeschlossen' };

/** Projektliste links, Details rechts: Beschreibung, Status und die verknüpften Aufgaben aus dem Planer. */
export function Projects({ tasks, onOpenChat }: { tasks: Task[] | null; onOpenChat: (conversationId: string) => void }) {
  const [list, setList] = useState<Project[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Project | null>(null);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState({ name: '', description: '', status: 'aktiv' as ProjectStatus });
  const [error, setError] = useState('');

  const reload = () => api.projects().then(setList);
  const loadDetail = (id: string) =>
    api.project(id).then((p) => {
      setDetail(p);
      if (p) setDraft({ name: p.name, description: p.description ?? '', status: p.status });
    });

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    if (selected) void loadDetail(selected);
    else setDetail(null);
  }, [selected]);

  async function create() {
    if (!name.trim()) return;
    const p = await api.createProject({ name: name.trim() });
    setName('');
    await reload();
    setSelected(p.id);
  }

  async function save() {
    if (!detail) return;
    setError('');
    try {
      await api.updateProject(detail.id, { name: draft.name.trim(), description: draft.description, status: draft.status });
      await reload();
      await loadDetail(detail.id);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove() {
    if (!detail || !window.confirm(`Projekt „${detail.name}“ löschen? Die Aufgaben bleiben im Planer.`)) return;
    await api.deleteProject(detail.id);
    setSelected(null);
    await reload();
  }

  const linkable = (tasks ?? []).filter((t) => !t.done && !detail?.taskIds.includes(t.id));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projekte</h1>
      </div>

      <div className="grid">
        <section>
          <div className="field-row">
            <input
              aria-label="Neues Projekt"
              placeholder="Neues Projekt"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void create()}
            />
            <button type="button" className="btn" onClick={() => void create()}>Anlegen</button>
          </div>

          {list && list.length === 0 && <div className="empty">Noch keine Projekte.</div>}
          {list?.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`task-open ${selected === p.id ? 'on' : ''}`}
              onClick={() => setSelected(p.id)}
            >
              <span className="task-name">{p.name}</span>
              <span className="sub">
                {STATUS_LABEL[p.status]} · {p.progress.done} von {p.progress.total} erledigt
              </span>
              <span className="progress" aria-hidden="true">
                <span style={{ width: p.progress.total ? `${(p.progress.done / p.progress.total) * 100}%` : '0%' }} />
              </span>
            </button>
          ))}
        </section>

        <section>
          {!detail && <div className="empty">Ein Projekt auswählen.</div>}
          {detail && (
            <div className="task-editor">
              <label className="label" htmlFor="project-name">Name</label>
              <input id="project-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />

              <label className="label" htmlFor="project-status">Status</label>
              <select
                id="project-status"
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value as ProjectStatus })}
              >
                {(Object.keys(STATUS_LABEL) as ProjectStatus[]).map((s) => (
                  <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                ))}
              </select>

              <label className="label" htmlFor="project-description">Beschreibung</label>
              <textarea
                id="project-description"
                rows={4}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />

              {error && <div className="error">{error}</div>}
              <div className="task-actions">
                <button type="button" className="btn" onClick={() => void save()}>Speichern</button>
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const c = await api.createProjectChat(detail.id, detail.name);
                    if (c) onOpenChat(c.id);
                  }}
                >
                  Chat im Projekt
                </button>
                <button type="button" className="btn" onClick={remove}>Projekt löschen</button>
              </div>

              <h2 className="label">Aufgaben</h2>
              {detail.tasks?.length === 0 && <div className="sub">Noch keine Aufgaben verknüpft.</div>}
              {detail.tasks?.map((t) => (
                <div key={t.id} className="field-row">
                  <input
                    type="checkbox"
                    aria-label={`${t.title} erledigt`}
                    checked={t.done}
                    onChange={async () => {
                      await api.updateTask(t.id, { done: !t.done });
                      await loadDetail(detail.id);
                      await reload();
                    }}
                  />
                  <span className="grow">{t.title}</span>
                  <button
                    type="button"
                    className="btn"
                    onClick={async () => {
                      await api.unlinkProjectTask(detail.id, t.id);
                      await loadDetail(detail.id);
                      await reload();
                    }}
                  >
                    Lösen
                  </button>
                </div>
              ))}

              {linkable.length > 0 && (
                <select
                  aria-label="Offene Aufgabe hinzufügen"
                  value=""
                  onChange={async (e) => {
                    if (!e.target.value) return;
                    await api.linkProjectTask(detail.id, e.target.value);
                    await loadDetail(detail.id);
                    await reload();
                  }}
                >
                  <option value="">Offene Aufgabe hinzufügen …</option>
                  {linkable.map((t) => (
                    <option key={t.id} value={t.id}>{t.title}</option>
                  ))}
                </select>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
