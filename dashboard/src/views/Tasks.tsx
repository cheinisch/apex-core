import { Fragment, useEffect, useMemo, useState } from 'react';
import { FlowEditor } from '../components/FlowEditor';
import { ScheduledMessages } from '../components/ScheduledMessages';
import { api } from '../lib/api';
import { briefingTemplate } from '../lib/flowBlocks';
import { formatDue, toLocalInput } from '../lib/dueFormat';
import type { Task, TaskAction, TaskFlow, TaskRepeat } from '../lib/types';
import { useSettings } from '../lib/settings';

type Filter = 'all' | 'open' | 'done';
interface Draft { title: string; details: string; due: string; done: boolean; flow: TaskFlow; action: TaskAction; freq: TaskRepeat['freq'] | ''; interval: number; days: number[] }

const emptyDraft = (): Draft => ({ title: '', details: '', due: '', done: false, flow: { nodes: [], edges: [] }, action: 'remind', freq: '', interval: 1, days: [] });

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const UNITS = { daily: 'Tage', weekly: 'Wochen', monthly: 'Monate', yearly: 'Jahre' };
const EVERY = { daily: 'täglich', weekly: 'wöchentlich', monthly: 'monatlich', yearly: 'jährlich' };

/** 1 = Montag … 7 = Sonntag. */
const weekday = (d: Date) => d.getDay() || 7;

/** Termin zum Speichern; bei Wochentagen auf den ersten gewählten Tag ab dem Termin verschoben. */
function dueDate(draft: Draft): string | null {
  if (!draft.due) return null;
  const d = new Date(draft.due);
  if (draft.freq === 'weekly' && draft.days.length) {
    while (!draft.days.includes(weekday(d))) d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

function repeatText(r: TaskRepeat): string {
  const every = r.interval > 1 ? `alle ${r.interval} ${UNITS[r.freq]}` : EVERY[r.freq];
  return r.freq === 'weekly' ? `${every}: ${(r.days ?? []).map((d) => WEEKDAYS[d - 1]).join(', ')}` : every;
}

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
    setDraft({
      title: t.title, details: t.details ?? '', due: toLocalInput(t.due), done: t.done, flow: t.flow ?? { nodes: [], edges: [] },
      action: t.action ?? 'remind', freq: t.repeat?.freq ?? '', interval: t.repeat?.interval ?? 1, days: t.repeat?.days ?? [],
    });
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
      const due = dueDate(draft);
      const { action, freq, interval, days } = draft;
      const repeat: TaskRepeat | null = freq ? { freq, interval, ...(freq === 'weekly' ? { days } : {}) } : null;
      if (isNew) {
        const created = await api.createTask({ title, details: draft.details, due, flow: draft.flow, repeat, action });
        setSelected(created.id);
      } else if (current) {
        await api.updateTask(current.id, { title, details: draft.details, due, done: draft.done, flow: draft.flow, repeat, action });
      }
      const saved = due ? toLocalInput(due) : '';
      setDraft((d) => ({ ...d, due: saved }));
      await reload();
    } catch {
      setError('Speichern fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  }

  // Was vor dem Speichern noch fehlt
  const missing = draft.freq === 'weekly' && !draft.days.length
    ? 'Wähle mindestens einen Wochentag.'
    : (draft.freq || draft.action === 'briefing') && !draft.due
      ? 'Dafür braucht die Aufgabe einen Termin.'
      : '';

  async function remove() {
    if (!current) return;
    await api.deleteTask(current.id);
    setSelected(null);
    await reload();
  }

  return (
    <div className="page tasks-page">
      <header className="page-head"><div className="label">Aufgaben</div><h1>Offen und erledigt</h1></header>

      <div className="tasks-layout">
        <section className="tasks-list">
          <div className="tasks-tools">
            <input aria-label="Aufgaben suchen" placeholder="Aufgaben suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select aria-label="Status filtern" className="task-select" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              <option value="all">Alle</option>
              <option value="open">Offen</option>
              <option value="done">Erledigt</option>
            </select>
            <button type="button" className="btn" onClick={startNew}>+ Neu</button>
          </div>

          <div>
            {list && visible.length === 0 && (
              <div className="empty">{list.length ? 'Keine passenden Aufgaben.' : 'Noch keine Aufgaben.'}</div>
            )}
            {visible.map((t, i) => (
              <Fragment key={t.id}>
                {(i === 0 || visible[i - 1].done !== t.done) && <div className="label tasks-group">{t.done ? 'Erledigt' : 'Offen'}</div>}
              <div className={`row-card ${selected === t.id ? 'selected' : ''}`}>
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
                      {t.repeat ? ` · ${repeatText(t.repeat)}` : ''}
                    </span>
                  )}
                </button>
              </div>
              </Fragment>
            ))}
          </div>
          <ScheduledMessages />
        </section>

        <section className="tasks-detail">
          {!isNew && !current && <div className="empty">Wähle eine Aufgabe oder lege eine neue an.</div>}
          {(isNew || current) && (
            <div className="task-editor">
              <div className="tasks-head">
                <div className="tasks-title">
                  <div className="label">{isNew ? 'Neue Aufgabe' : 'Aufgabe bearbeiten'}</div>
              <input
                className="task-name"
                aria-label="Titel der Aufgabe"
                placeholder="Titel"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              />

                </div>
              <div className="task-actions">
                <button type="button" className="btn" disabled={saving || !draft.title.trim() || !!missing} onClick={() => void save()}>
                  {saving ? 'Speichert …' : 'Speichern'}
                </button>
                {current && <button type="button" className="link" onClick={() => void remove()}>Löschen</button>}
              </div>
              </div>
              {error && <p className="empty" role="alert" style={{ marginTop: 12 }}>{error}</p>}
              {current && (
                <p className="sub" style={{ marginTop: 18 }}>
                  Angelegt {formatDue(current.createdAt)} · geändert {formatDue(current.updatedAt)}
                </p>
              )}

              <div className="tasks-cards">
                <div className="tasks-card">
                  <div className="label">Beschreibung</div>
              <textarea
                className="task-details"
                aria-label="Details"
                placeholder="Details"
                rows={5}
                maxLength={5000}
                value={draft.details}
                onChange={(e) => setDraft((d) => ({ ...d, details: e.target.value }))}
              />

                </div>
                <div className="tasks-card">
                  <div className="label">Termin</div>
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

              <div className="task-prop">
                <label className="task-label" htmlFor="task-repeat">Wiederholen</label>
                <select
                  id="task-repeat"
                  className="task-select"
                  value={draft.freq}
                  onChange={(e) => {
                    const freq = e.target.value as Draft['freq'];
                    setDraft((d) => ({
                      ...d,
                      freq,
                      days: freq === 'weekly' && !d.days.length ? [weekday(d.due ? new Date(d.due) : new Date())] : d.days,
                    }));
                  }}
                >
                  <option value="">Nie</option>
                  <option value="daily">Täglich</option>
                  <option value="weekly">Wöchentlich</option>
                  <option value="monthly">Monatlich</option>
                  <option value="yearly">Jährlich</option>
                </select>
              </div>
              {draft.freq && (
                <div className="task-prop">
                  <label className="task-label" htmlFor="task-interval">Alle</label>
                  <span>
                    <input
                      id="task-interval"
                      type="number"
                      min={1}
                      max={99}
                      className="task-date task-interval"
                      value={draft.interval}
                      onChange={(e) => setDraft((d) => ({ ...d, interval: Math.min(99, Math.max(1, Math.round(Number(e.target.value)) || 1)) }))}
                    />{' '}
                    {UNITS[draft.freq]}
                  </span>
                </div>
              )}
              {draft.freq === 'weekly' && (
                <div className="task-prop">
                  <span className="task-label">Tage</span>
                  <span className="weekdays">
                    {WEEKDAYS.map((name, i) => {
                      const day = i + 1;
                      const on = draft.days.includes(day);
                      return (
                        <button
                          type="button"
                          key={name}
                          className={`weekday ${on ? 'on' : ''}`}
                          aria-pressed={on}
                          onClick={() => setDraft((d) => ({ ...d, days: on ? d.days.filter((x) => x !== day) : [...d.days, day].sort() }))}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </span>
                </div>
              )}
              <div className="task-prop">
                <label className="task-label" htmlFor="task-action">Zum Termin</label>
                <select
                  id="task-action"
                  className="task-select"
                  value={draft.action}
                  onChange={(e) => {
                    const action = e.target.value as TaskAction;
                    setDraft((d) => ({ ...d, action, flow: action === 'briefing' && !d.flow.nodes.length ? briefingTemplate() : d.flow }));
                  }}
                >
                  <option value="remind">Erinnern</option>
                  <option value="briefing">Morgen-Briefing erstellen</option>
                </select>
              </div>
              {draft.freq && <p className="sub">„Erledigt“ beendet die Wiederholung.</p>}
              {missing && <p className="sub">{missing}</p>}

                </div>
              </div>

        <div className="flow-wrap">
          {draft.action === 'briefing' && !draft.flow.nodes.length && (
            <button type="button" className="link" onClick={() => setDraft((d) => ({ ...d, flow: briefingTemplate() }))}>
              Briefing-Bausteine einfügen
            </button>
          )}
          <FlowEditor flow={draft.flow} onChange={(flow) => setDraft((d) => ({ ...d, flow }))} />
        </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
