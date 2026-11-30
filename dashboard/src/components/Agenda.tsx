import { useEffect, useState } from 'react';
import type { AgendaData, AgendaEvent, NextcloudCalendar, Task } from '../lib/types';
import { api } from '../lib/api';
import { formatDue } from '../lib/dueFormat';
import { useSettings } from '../lib/settings';

interface Row {
  key: string;
  at: number | null;
  time: string;
  title: string;
  sub?: string;
  /** Erledigen/Löschen; Termine haben keine Aktionen. */
  act?: { done: () => Promise<void>; del: () => Promise<void> };
}

function eventTime(e: AgendaEvent): string {
  if (e.allDay) return 'ganztägig';
  return new Date(e.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

/** „18:00 Einkaufen“ → heute 18:00; ohne Uhrzeit bleibt die Aufgabe ohne Termin. */
export function parseQuickTask(text: string, now: Date = new Date()): { title: string; due: string | null } | null {
  const raw = text.trim();
  if (!raw) return null;
  const m = /^(\d{1,2})[:.](\d{2})\s+(.+)$/.exec(raw);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 24 && min < 60) {
      const d = new Date(now);
      d.setHours(h, min, 0, 0);
      return { title: m[3].trim(), due: d.toISOString() };
    }
  }
  return { title: raw, due: null };
}

interface Props {
  tasks: Task[] | null;
  agenda: AgendaData | null;
  /** Priorisierte Nextcloud-Aufgabenliste (Kennung), leer = alle Listen. */
  list: string;
  /** Alle Listen geladen, obwohl eine priorisiert ist. */
  all: boolean;
  onList: (id: string) => void;
  onAll: () => void;
  onChanged: () => void;
}

/**
 * Agenda: heutige Nextcloud-Termine (noch nicht vorbei), offene Nextcloud-Aufgaben und alle offenen Planer-Aufgaben, nach Fälligkeit sortiert
 * (ohne Termin zuletzt). Ist eine Liste priorisiert, kommen die Nextcloud-Aufgaben zunächst nur aus ihr; „Weitere laden“ holt die übrigen Listen.
 */
export function Agenda({ tasks, agenda, list, all, onList, onAll, onChanged }: Props) {
  const [lists, setLists] = useState<NextcloudCalendar[]>([]);
  const configured = agenda?.configured === true;
  useEffect(() => {
    if (!configured) return;
    api.nextcloudCalendars().then((c) => setLists(c.tasks.filter((l) => l.read)), () => setLists([]));
  }, [configured]);

  // Auswahl nur bei mehr als einer eingeblendeten Liste; sonst ist eine Priorisierung sinnlos und wird zurückgesetzt.
  const hidden = useSettings().agendaHidden ?? [];
  const visible = lists.filter((l) => !hidden.includes(l.id));
  const showPicker = visible.length > 1;
  useEffect(() => {
    if (configured && lists.length > 0 && !showPicker && list) onList('');
  }, [configured, lists.length, showPicker, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gone, setGone] = useState<Set<string>>(new Set()); // sofort ausgeblendet, bis die Liste neu geladen ist
  const [confirm, setConfirm] = useState<string | null>(null); // Zeile, deren Löschen bestätigt werden muss

  const now = new Date();

  const rows: Row[] = [];
  for (const e of agenda?.events ?? []) {
    const end = new Date(e.end ?? e.start).getTime();
    if (!e.allDay && end < now.getTime()) continue;
    rows.push({ key: `e:${e.uid}:${e.start}`, at: e.allDay ? 0 : new Date(e.start).getTime(), time: eventTime(e), title: e.title, sub: e.location ?? undefined });
  }
  for (const t of tasks ?? []) {
    if (t.done) continue;
    const at = t.due ? new Date(t.due).getTime() : null;
    rows.push({
      key: `t:${t.id}`, at, time: formatDue(t.due) ?? '—', title: t.title,
      act: { done: () => api.updateTask(t.id, { done: true }), del: () => api.deleteTask(t.id) },
    });
  }
  for (const t of agenda?.tasks ?? []) {
    if (t.done) continue;
    const at = t.due ? new Date(t.due).getTime() : null;
    rows.push({
      key: `n:${t.uid}`, at, time: formatDue(t.due) ?? '—', title: t.title, sub: t.calendar,
      act: { done: () => api.completeAgendaTask(t.uid), del: () => api.deleteAgendaTask(t.uid) },
    });
  }
  rows.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  const shown = rows.filter((r) => !gone.has(r.key));

  async function run(r: Row, kind: 'done' | 'del') {
    if (!r.act) return;
    if (kind === 'del' && confirm !== r.key) {
      setConfirm(r.key);
      setTimeout(() => setConfirm((c) => (c === r.key ? null : c)), 3000);
      return;
    }
    setConfirm(null);
    setError('');
    setGone((g) => new Set(g).add(r.key));
    try {
      await r.act[kind]();
      onChanged();
    } catch (err) {
      setGone((g) => { const n = new Set(g); n.delete(r.key); return n; });
      setError((err as Error).message || 'Aktion fehlgeschlagen.');
    }
  }

  async function add() {
    const parsed = parseQuickTask(text);
    if (!parsed || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.createTask(parsed);
      setText('');
      onChanged();
    } catch {
      setError('Speichern fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="br">
      <div className="ahead">
        <span className="label">Agenda · Heute</span>
        <span className="label">{shown.length} offen</span>
      </div>
      {showPicker && (
        <div className="add">
          <select className="model-select" value={list} onChange={(e) => onList(e.target.value)} aria-label="Priorisierte Aufgabenliste">
            <option value="">Alle Listen</option>
            {visible.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          {list && !all && <button type="button" className="model-select" onClick={onAll}>Weitere laden</button>}
        </div>
      )}
      {agenda?.tasksError && <div className="sub">{agenda.tasksError}</div>}
      {shown.length === 0 && <div className="item">Heute ist nichts offen</div>}
      {shown.map((r) => (
        <div className="item" key={r.key}>
          <span className="time">{r.time}</span>
          <div className="item-body">
            {r.title}
            {r.sub && <div className="sub">{r.sub}</div>}
          </div>
          {r.act && (
            <div className="item-actions">
              <button type="button" title="Als erledigt markieren" aria-label="Als erledigt markieren" onClick={() => void run(r, 'done')}>✓</button>
              <button type="button" className={confirm === r.key ? 'sure' : ''} title="Löschen" aria-label="Löschen" onClick={() => void run(r, 'del')}>
                {confirm === r.key ? 'Löschen?' : '✕'}
              </button>
            </div>
          )}
        </div>
      ))}
      <form className="add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Neue Aufgabe, z. B. 18:00 Einkaufen"
          maxLength={200}
          aria-label="Neue Aufgabe"
        />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Aufgabe anlegen">+</button>
      </form>
      {error && <div className="sub">{error}</div>}
    </div>
  );
}
