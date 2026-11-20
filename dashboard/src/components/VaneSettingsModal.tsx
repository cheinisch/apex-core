import { useState } from 'react';
import type { VaneStatus } from '../lib/types';

export type VaneConnStatus = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  host: string;
  port: string;
  onHostChange: (v: string) => void;
  onPortChange: (v: string) => void;
  onConnect: () => void;
  status: VaneConnStatus;
  info: VaneStatus | null;
  onSelect: (kind: 'chat' | 'embed', provider: string, model: string) => void;
  onReset: () => void;
}

/** Adresse der Vane-Instanz (Websuche) eintragen, prüfen und die Modelle von Vane anzeigen. */
export function VaneSettingsModal({ open, onClose, host, port, onHostChange, onPortChange, onConnect, status, info, onSelect, onReset }: Props) {
  const [error, setError] = useState('');
  if (!open) return null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = port.trim();
    if (p && (!/^\d{1,5}$/.test(p) || Number(p) < 1 || Number(p) > 65535)) {
      setError('Der Port muss eine Zahl zwischen 1 und 65535 sein.');
      return;
    }
    setError('');
    onConnect();
  }

  const isActive = (provider: string, model: string, target: { provider: string; model: string }) =>
    target.provider === provider && target.model === model;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Vane-Einstellungen</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={submit}>
          <label className="label" htmlFor="vane-host">IP-Adresse und Port</label>
          <div className="field-row">
            <input id="vane-host" value={host} onChange={(e) => onHostChange(e.target.value)} placeholder="172.16.2.32" />
            <input id="vane-port" value={port} onChange={(e) => onPortChange(e.target.value)} placeholder="3000" inputMode="numeric" style={{ flex: '0 0 110px' }} />
            <button type="submit" className="btn">{status.kind === 'loading' ? 'Prüft …' : 'Verbinden'}</button>
          </div>
          <div className="hint">
            Die Adresse nutzt der Apex-Core über den Tools-Dienst, nicht der Browser. Leer lassen, um die Vorgabe
            `APEX_VANE_URL` des Tools-Dienstes zu nutzen.
          </div>
          {error && <div className="status error"><span className="dot err" />{error}</div>}
          {status.text && <div className={`status ${status.kind}`}><span className={`dot ${status.kind === 'ok' ? 'ok' : status.kind === 'error' ? 'err' : 'warn'}`} />{status.text}</div>}
        </form>

        {info && info.list.length > 0 && (
          <div className="field">
            <div className="label">Gefundene Modelle</div>
            <div className="hint">
              Klick auf ein Modell setzt es für Chat bzw. Embedding. Ohne Auswahl gilt die Vorgabe des Tools-Dienstes.
            </div>
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={onReset}>Auswahl zurücksetzen</button>
            <div className="models">
              {info.list.map((p) => (
                <div key={p.name} className="model-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                  <span>{p.name}</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <span className="mono muted">Chat:</span>
                    {p.chatModels.length === 0 && <span className="muted">–</span>}
                    {p.chatModels.map((m) => (
                      <button
                        key={`c-${m}`}
                        type="button"
                        className="pill"
                        style={isActive(p.name, m, info.chat) ? { borderColor: 'var(--cyan)', color: 'var(--cyan)' } : undefined}
                        onClick={() => onSelect('chat', p.name, m)}
                      >
                        {isActive(p.name, m, info.chat) ? '✓ ' : ''}{m}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    <span className="mono muted">Embedding:</span>
                    {p.embeddingModels.length === 0 && <span className="muted">–</span>}
                    {p.embeddingModels.map((m) => (
                      <button
                        key={`e-${m}`}
                        type="button"
                        className="pill"
                        style={isActive(p.name, m, info.embed) ? { borderColor: 'var(--cyan)', color: 'var(--cyan)' } : undefined}
                        onClick={() => onSelect('embed', p.name, m)}
                      >
                        {isActive(p.name, m, info.embed) ? '✓ ' : ''}{m}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
