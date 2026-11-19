import { Bar } from '../components/SystemStrip';
import type { SystemInfo, Task } from '../lib/types';

export function Tasks({ tasks }: { tasks: Task[] | null }) {
  return (
    <div className="page">
      <header className="page-head"><div className="label">Aufgaben</div><h1>Offen und erledigt</h1></header>
      <section className="narrow">
        {tasks?.map((t) => (
          <div className="row-card" key={t.id}>
            <span className={`check ${t.done ? 'done' : ''}`} />
            <div className="grow">
              <div className={`title ${t.done ? 'muted strike' : ''}`}>{t.title}</div>
              {t.meta && <div className="sub">{t.meta}</div>}
            </div>
            <span className="mono muted">{t.time ?? ''}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

export function Memory() {
  return (
    <div className="page">
      <header className="page-head"><div className="label">Wissen</div><h1>Zweites Gehirn</h1></header>
      <section className="narrow empty">Hier erscheinen Notizen und Erinnerungen, sobald der Gedächtnis-Agent angebunden ist.</section>
    </div>
  );
}

export function System({ system }: { system: SystemInfo | null }) {
  return (
    <div className="page">
      <header className="page-head"><div className="label">System</div><h1>{system?.host ?? '—'}</h1></header>
      {system && (
        <section className="narrow">
          <Bar label="CPU" value={system.cpu} />
          <Bar label="RAM" value={system.ram} />
          <div style={{ height: 20 }} />
          {system.services.map((s) => (
            <div className="row-card" key={s.name}>
              <span className={`dot ${s.ok ? 'ok' : 'warn'}`} />
              <div className="grow title">{s.name}</div>
              <span className="mono muted">{s.value}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
