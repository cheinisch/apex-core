import type { Task } from '../lib/types';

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
