import { Bar } from '../components/SystemStrip';
import type { SystemInfo } from '../lib/types';

export function System({ system }: { system: SystemInfo | null }) {
  return (
    <div className="page">
      <header className="page-head"><div className="label">System</div><h1>{system?.host ?? '—'}</h1></header>
      {system && (
        <section className="narrow">
          <Bar label="CPU" value={system.cpu} />
          <Bar label="RAM" value={system.ram} />
          {system.gpu && <Bar label="GPU" value={system.gpu.util} />}
          {system.gpu && <Bar label="VRAM" value={system.gpu.vram} />}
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
