import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { formatDue } from '../lib/dueFormat';
import type { Task } from '../lib/types';

export function Tasks({ tasks }: { tasks: Task[] | null }) {
  const [list, setList] = useState<Task[] | null>(tasks);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => setList(tasks), [tasks]);

  const reload = () => api.tasks().then(setList);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await api.createTask({ title: title.trim(), due: due ? new Date(due).toISOString() : null });
      setTitle('');
      setDue('');
      await reload();
    } finally {
      setSaving(false);
    }
  }

  async function toggle(t: Task) {
    await api.updateTask(t.id, { done: !t.done });
    await reload();
  }

  async function remove(id: string) {
    await api.deleteTask(id);
    await reload();
  }

  const open = list?.filter((t) => !t.done) ?? [];
  const finished = list?.filter((t) => t.done) ?? [];

  return (
    <div className="page">
      <header className="page-head"><div className="label">Aufgaben</div><h1>Offen und erledigt</h1></header>

      <form className="field narrow" onSubmit={add}>
        <div className="field-row">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Neue Aufgabe" />
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Fällig am" />
        </div>
        <button type="submit" className="btn" style={{ marginTop: 14 }} disabled={saving || !title.trim()}>
          {saving ? 'Speichert …' : 'Hinzufügen'}
        </button>
      </form>

      <section className="narrow" style={{ marginTop: 24 }}>
        {list && open.length === 0 && finished.length === 0 && <div className="empty">Noch keine Aufgaben.</div>}
        {open.map((t) => <TaskRow key={t.id} task={t} onToggle={toggle} onDelete={remove} />)}
        {finished.length > 0 && <div className="label" style={{ marginTop: 24 }}>Erledigt</div>}
        {finished.map((t) => <TaskRow key={t.id} task={t} onToggle={toggle} onDelete={remove} />)}
      </section>
    </div>
  );
}

function TaskRow({ task: t, onToggle, onDelete }: { task: Task; onToggle: (t: Task) => void; onDelete: (id: string) => void }) {
  const dueText = formatDue(t.due);
  return (
    <div className="row-card">
      <button
        type="button"
        className={`check ${t.done ? 'done' : ''}`}
        aria-label={t.done ? 'Als offen markieren' : 'Als erledigt markieren'}
        onClick={() => onToggle(t)}
      />
      <div className="grow">
        <div className={`title ${t.done ? 'muted strike' : ''}`}>{t.title}</div>
        {dueText && <div className="sub">{dueText}</div>}
      </div>
      <button type="button" className="link" aria-label="Löschen" onClick={() => onDelete(t.id)}>✕</button>
    </div>
  );
}
