import { useEffect, useMemo, useState } from 'react';
import { FlowEditor } from '../components/FlowEditor';
import { ScheduledMessages } from '../components/ScheduledMessages';
import { api } from '../lib/api';
import { formatDue, toLocalInput } from '../lib/dueFormat';
import type { Task, TaskFlow } from '../lib/types';
import { useSettings } from '../lib/settings';

type Filter = 'all' | 'open' | 'done';
interface Draft { title: string; details: string; due: string; done: boolean; flow: TaskFlow }

const emptyDraft = (): Draft => ({ title: '', details: '', due: '', done: false, flow: { nodes: [], edges: [] } });

/** Aufgabenliste links, Editor rechts; der Ablauf mit Bausteinen steht darunter. */
export function Tasks({ tasks }: { tasks: Task[] | null }) {
  const [list, setList] = useState<Task[] | null>(tasks);
  // Ausgewählt ist eine Aufgaben-ID, `'new'` für eine neue Aufgabe oder `null` für keine.
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const settings = useSettings();
  // Überfällig markieren, sobald die Web-Oberfläche als Ausgabekanal gewählt ist (Einstellung taskNotify)
  const showOverdue = settings.taskNotify !== 'telegram';
  const isOverdue = (t: Task) => showOverdue && !t.done && !!t.due && Date.parse(t.due) <= Date.now();

  useEffect(() => setList(tasks), [tasks]);

  const reload = () => api.tasks().then(setList);
  const isNew = selected === 'new';
  const current = list?.find((t) => t.id === selected) ?? null;

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('de-DE');
    return (list ?? []).filter((t) => {
      if (filter === 'open' && t.done) return false;
      if (filter === 'done' && !t.done) return false;
      return t.title.toLocaleLowerCase('de-DE').includes(q);
    });
  }, [list, filter, query]);

  function open(t: Task) {
    setSelected(t.id);
    setDraft({ title: t.title, details: t.details ?? '', due: toLocalInput(t.due), done: t.done, flow: t.flow ?? { nodes: [], edges: [] } });
    setError('');
  }

  function startNew() {
    setSelected('new');
    setDraft(emptyDraft());
    setError('');
  }

  async function toggle(t: Task) {
    await api.updateTask(t.id, { done: !t.done });
    if (selected === t.id) setDraft((d) => ({ ...d, done: !t.done }));
    await reload();
  }

  async function save() {
    const title = draft.title.trim();
    if (!title) return;
    setSaving(true);
    setError('');
    try {
      const due = draft.due ? new Date(draft.due).toISOString() : null;
      if (isNew) {
        const created = await api.createTask({ title, details: draft.details, due, flow: draft.flow });
        setSelected(created.id);
      } else if (current) {
        await api.updateTask(current.id, { title, details: draft.details, due, done: draft.done, flow: draft.flow });
      }
      await reload();
    } catch {
      setError('Speichern fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!current) return;
    await api.deleteTask(current.id);
    setSelected(null);
    await reload();
  }

  return (
    <div className="page">
      <header className="page-head"><div className="label">Aufgaben</div><h1>Offen und erledigt</h1></header>

      <div className="grid">
        <section>
          <div className="field-row" style={{ marginTop: 0 }}>
            <input aria-label="Aufgaben suchen" placeholder="Aufgaben suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select aria-label="Status filtern" className="task-select" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              <option value="all">Alle</option>
              <option value="open">Offen</option>
              <option value="done">Erledigt</option>
            </select>
            <button type="button" className="btn" onClick={startNew}>+ Neu</button>
          </div>

          <div style={{ marginTop: 20 }}>
            {list && visible.length === 0 && (
              <div className="empty">{list.length ? 'Keine passenden Aufgaben.' : 'Noch keine Aufgaben.'}</div>
            )}
            {visible.map((t) => (
              <div className={`row-card ${selected === t.id ? 'selected' : ''}`} key={t.id}>
                <button
                  type="button"
                  className={`check ${t.done ? 'done' : ''}`}
                  aria-label={t.done ? 'Als offen markieren' : 'Als erledigt markieren'}
                  onClick={() => void toggle(t)}
                />
                <button type="button" className="task-open" onClick={() => open(t)}>
                  <span className={`title ${t.done ? 'muted strike' : ''}`}>{t.title}</span>
                  {formatDue(t.due) && (
                    <span className={`sub ${isOverdue(t) ? 'overdue' : ''}`}>
                      {formatDue(t.due)}
                      {isOverdue(t) ? ' · überfällig' : ''}
                    </span>
                  )}
                </button>
              </div>
            ))}
          </div>
          <ScheduledMessages />
        </section>

        <section>
          {!isNew && !current && <div className="empty">Wähle eine Aufgabe oder lege eine neue an.</div>}
          {(isNew || current) && (
            <div className="task-editor">
              <div className="label">{isNew ? 'Neue Aufgabe' : 'Aufgabe bearbeiten'}</div>
              <input
                className="task-name"
                aria-label="Titel der Aufgabe"
                placeholder="Titel"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              />

              <textarea
                className="task-details"
                aria-label="Details"
                placeholder="Details"
                rows={5}
                maxLength={5000}
                value={draft.details}
                onChange={(e) => setDraft((d) => ({ ...d, details: e.target.value }))}
              />

              <div className="task-prop">
                <span className="task-label">Erledigt</span>
                <button
                  type="button"
                  className={`checkbox ${draft.done ? 'on' : ''}`}
                  aria-pressed={draft.done}
                  aria-label="Erledigt"
                  onClick={() => setDraft((d) => ({ ...d, done: !d.done }))}
                />
              </div>
              <div className="task-prop">
                <label className="task-label" htmlFor="task-due">Fällig am</label>
                <input
                  id="task-due"
                  type="datetime-local"
                  className="task-date"
                  value={draft.due}
                  onChange={(e) => setDraft((d) => ({ ...d, due: e.target.value }))}
                />
              </div>

              <div className="task-actions">
                <button type="button" className="btn" disabled={saving || !draft.title.trim()} onClick={() => void save()}>
                  {saving ? 'Speichert …' : 'Speichern'}
                </button>
                {current && <button type="button" className="link" onClick={() => void remove()}>Löschen</button>}
              </div>
              {error && <p className="empty" role="alert" style={{ marginTop: 12 }}>{error}</p>}
              {current && (
                <p className="sub" style={{ marginTop: 18 }}>
                  Angelegt {formatDue(current.createdAt)} · geändert {formatDue(current.updatedAt)}
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      {(isNew || current) && (
        <div className="flow-wrap">
          <FlowEditor flow={draft.flow} onChange={(flow) => setDraft((d) => ({ ...d, flow }))} />
        </div>
      )}
    </div>
  );
}
