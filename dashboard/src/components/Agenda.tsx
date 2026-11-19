import type { Task } from '../lib/types';

export function Agenda({ tasks }: { tasks: Task[] | null }) {
  const open = tasks?.filter((t) => !t.done) ?? [];
  return (
    <div className="br">
      <div className="ahead">
        <span className="label">Agenda · Heute</span>
        <span className="label">{open.length} offen</span>
      </div>
      {open.length === 0 && <div className="item">Heute ist nichts offen</div>}
      {open.map((t) => (
        <div className="item" key={t.id}>
          <span className="time">{t.time ?? '—'}</span>
          <div>
            {t.title}
            {t.meta && <div className="sub">{t.meta}</div>}
          </div>
        </div>
      ))}
      <div className="add"><span>Neue Aufgabe, z. B. 18:00 Einkaufen</span><span>+</span></div>
    </div>
  );
}
