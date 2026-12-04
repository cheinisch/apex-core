import { useEffect, useState } from 'react';
import type { Agent, SystemInfo, TaskRun } from '../lib/types';

/** Höchstens so viele laufende Agenten stehen einzeln im Panel, der Rest als „+N weitere“. */
const MAX_RUNNING = 4;
const MAX_FAILED = 2;
/** Automatische Hintergrundläufe (das Gedächtnis prüft nach jeder Chat-Antwort): nicht als „aktiv“ anzeigen, Fehler schon. */
const BACKGROUND = new Set(['memory']);

/** Laufzeit als m:ss; ohne Startzeit (älterer Core, Demo) nichts. */
function elapsed(startedAt: string | undefined, now: number): string {
  if (!startedAt) return '';
  const s = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ago(at: string, now: number): string {
  const min = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60000));
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min`;
  return `vor ${Math.floor(min / 60)} Std`;
}

/** Tickt jede Sekunde, solange `active` – nur dann ändern sich die Laufzeiten. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export function SystemStrip({ system, agents, taskRuns }: { system: SystemInfo | null; agents: Agent[] | null; taskRuns: TaskRun[] | null }) {
  const tasks = taskRuns ?? [];
  const running = agents?.filter((a) => a.status === 'running' && !BACKGROUND.has(a.id)) ?? [];
  const failed = agents?.filter((a) => a.status === 'error' && a.lastRun) ?? [];
  const now = useNow(running.length > 0 || failed.length > 0 || tasks.length > 0);
  const dot = failed.length ? 'err' : running.length ? 'think pulse' : '';
  const summary = `${running.length} aktiv${failed.length ? ` · ${failed.length} Fehler` : ''}`;
  return (
    <div className="tr">
      <div className="label">System</div>
      <div className="chips">
        <div className="chip">
          Agenten <b>{summary}</b>
          <span className={`dot ${dot}`} />
        </div>
        {system?.services.map((s) => (
          <div className="chip" key={s.name}>
            {s.name} <b>{s.value}</b>
            <span className={`dot ${s.ok ? 'ok' : 'warn'}`} />
          </div>
        ))}
        <div className="chip">
          Tasks <b>{tasks.length} aktiv</b>
          <span className={`dot ${tasks.length ? 'think pulse' : ''}`} />
        </div>
      </div>
      {system && (
        <div className="bars">
          <Bar label="CPU" value={system.cpu} />
          <Bar label="RAM" value={system.ram} />
        </div>
      )}
      {(running.length > 0 || failed.length > 0 || tasks.length > 0) && (
        <div className="chips live">
          {tasks.map((t) => (
            <div className="chip run" key={t.id}>
              <b>Task</b>
              <span className="run-task">{t.title}</span>
              <span className="run-time">{elapsed(t.startedAt, now)}</span>
              <span className="dot think pulse" />
            </div>
          ))}
          {running.slice(0, MAX_RUNNING).map((a) => (
            <div className="chip run" key={a.id}>
              <b>{a.name}</b>
              <span className="run-task">{a.task}</span>
              <span className="run-time">{elapsed(a.startedAt, now)}</span>
              <span className="dot think pulse" />
            </div>
          ))}
          {running.length > MAX_RUNNING && (
            <div className="chip run"><span className="run-task">+{running.length - MAX_RUNNING} weitere</span></div>
          )}
          {failed.slice(0, MAX_FAILED).map((a) => (
            <div className="chip run" key={a.id} title={a.lastRun?.error}>
              <b>{a.name}</b>
              <span className="run-task">{a.lastRun?.error ?? a.lastRun?.task}</span>
              <span className="run-time err">{a.lastRun ? ago(a.lastRun.at, now) : ''}</span>
              <span className="dot err" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="bar">
      <div className="l"><span>{label}</span><span>{value} %</span></div>
      <div className="t"><div className="f" style={{ width: `${value}%` }} /></div>
    </div>
  );
}
