import { useState } from 'react';
import type { ActivityEvent, Agent, AgentStatus } from '../lib/types';
import { saveSettings, useSettings } from '../lib/settings';
import { AgentSettingsModal } from '../components/AgentSettingsModal';

const STATUS: Record<AgentStatus, { label: string; cls: string }> = {
  running: { label: 'aktiv', cls: 'ok' },
  idle: { label: 'bereit', cls: 'idle' },
  error: { label: 'Fehler', cls: 'err' },
};

/** Agenten, deren Modell in den Einstellungen wählbar ist; der Orchestrator bleibt beim Chat-Modell. */
const CONFIGURABLE = ['supervisor', 'ops', 'comm', 'price', 'research', 'code', 'weather', 'astro', 'warnings', 'stocks', 'news', 'memory', 'calendar', 'route'];

function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} min`;
  return `vor ${Math.round(m / 60)} h`;
}

export function Agents({ agents, activity }: { agents: Agent[] | null; activity: ActivityEvent[] | null }) {
  const s = useSettings();
  const [openId, setOpenId] = useState<string | null>(null);
  const openAgent = agents?.find((a) => a.id === openId) ?? null;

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
              {a.model && <span className="mono muted">{a.model}</span>}
              {CONFIGURABLE.includes(a.id) && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Einstellungen für ${a.name}`}
                  title="Modell einstellen"
                  onClick={() => setOpenId(a.id)}
                >
                  ⚙
                </button>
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
              <span className="grow muted">{e.agent} · {e.detail}{e.error ? ` – ${e.error}` : ''}</span>
              <span className="mono muted">{(e.durationMs / 1000).toFixed(1)} s</span>
              <span className={e.ok ? 'okc' : 'errc'}>{e.ok ? '✓' : '✕'}</span>
            </div>
          ))}
        </section>
      </div>
      {openAgent && (
        <AgentSettingsModal
          open
          onClose={() => setOpenId(null)}
          name={openAgent.name}
          selected={s.agentModels?.[openAgent.id] ?? ''}
          chatModel={s.model}
          availableModels={s.availableModels}
          onSelect={(model) => saveSettings({ agentModels: { ...s.agentModels, [openAgent.id]: model } })}
        />
      )}
    </div>
  );
}
