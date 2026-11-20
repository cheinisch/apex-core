import type { ActivityEvent, Agent, AgentStatus } from '../lib/types';
import { saveSettings, useSettings } from '../lib/settings';

const STATUS: Record<AgentStatus, { label: string; cls: string }> = {
  running: { label: 'aktiv', cls: 'ok' },
  idle: { label: 'bereit', cls: 'idle' },
  error: { label: 'Fehler', cls: 'err' },
};

function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} min`;
  return `vor ${Math.round(m / 60)} h`;
}

/** Modell eines Hintergrund-Agenten wählen; ohne Auswahl gilt das Chat-Modell. */
function AgentModelSelect({ id, name }: { id: string; name: string }) {
  const s = useSettings();
  const current = s.agentModels?.[id] ?? '';
  const options = [...new Set([...s.availableModels, ...(current ? [current] : [])])];
  return (
    <select
      className="agent-model"
      aria-label={`Modell für ${name}`}
      title="Modell für diesen Agenten"
      value={current}
      onChange={(e) => saveSettings({ agentModels: { ...s.agentModels, [id]: e.target.value } })}
    >
      <option value="">Chat-Modell{s.model ? ` (${s.model})` : ''}</option>
      {options.map((m) => (
        <option key={m} value={m}>{m}</option>
      ))}
    </select>
  );
}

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
                <div className="sub">{a.status === 'running' && a.task ? `läuft: ${a.task}` : a.role}</div>
                {a.lastRun && (
                  <div className="sub">
                    Letzter Lauf {ago(a.lastRun.at)} · {a.lastRun.ok ? 'ok' : `Fehler: ${a.lastRun.error}`}
                  </div>
                )}
              </div>
              {['research', 'code'].includes(a.id) ? (
                <AgentModelSelect id={a.id} name={a.name} />
              ) : (
                a.model && <span className="mono muted">{a.model}</span>
              )}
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
