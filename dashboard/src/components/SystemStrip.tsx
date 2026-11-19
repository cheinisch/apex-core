import type { Agent, SystemInfo } from '../lib/types';

export function SystemStrip({ system, agents }: { system: SystemInfo | null; agents: Agent[] | null }) {
  const running = agents?.filter((a) => a.status === 'running').length ?? 0;
  return (
    <div className="tr">
      <div className="label">System</div>
      <div className="chips">
        <div className="chip">
          Agenten <b>{running} aktiv</b>
          <span className={`dot ${running ? 'ok' : 'warn'}`} />
        </div>
        {system?.services.map((s) => (
          <div className="chip" key={s.name}>
            {s.name} <b>{s.value}</b>
            <span className={`dot ${s.ok ? 'ok' : 'warn'}`} />
          </div>
        ))}
      </div>
      {system && (
        <div className="bars">
          <Bar label="CPU" value={system.cpu} />
          <Bar label="RAM" value={system.ram} />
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
