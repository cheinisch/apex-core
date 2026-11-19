import type { ActivityEvent, Agent, AgentStatus } from '../lib/types';

const STATUS: Record<AgentStatus, { label: string; cls: string }> = {
  running: { label: 'aktiv', cls: 'ok' },
  idle: { label: 'bereit', cls: 'idle' },
  waiting: { label: 'wartet', cls: 'warn' },
  error: { label: 'Fehler', cls: 'err' },
};

export function Agents({ agents, activity }: { agents: Agent[] | null; activity: ActivityEvent[] | null }) {
  return (
    <div className="page">
      <header className="page-head">
        <div className="label">Agenten</div>
        <h1>Wer gerade arbeitet</h1>
      </header>
      <div className="grid">
        <section>
          {agents?.map((a) => (
            <div className="row-card" key={a.id}>
              <span className={`dot ${STATUS[a.status].cls}`} />
              <div className="grow">
                <div className="title">{a.name}</div>
                <div className="sub">{a.task ?? a.role}</div>
              </div>
              <span className="mono muted">{a.model}</span>
              <span className={`tag ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span>
            </div>
          ))}
        </section>
        <section>
          <div className="label section-label">Was geschah</div>
          {activity?.map((e) => (
            <div className="log-row" key={e.id}>
              <span className="mono">{e.tool}</span>
              <span className="grow muted">{e.agent} · {e.detail}</span>
              <span className="mono muted">{(e.durationMs / 1000).toFixed(1)} s</span>
              <span className={e.ok ? 'okc' : 'errc'}>{e.ok ? '✓' : '✕'}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
