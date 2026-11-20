import { useState } from 'react';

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
}

/** Adresse der Vane-Instanz (Websuche) eintragen und prüfen, ob sie erreichbar ist und die Modelle passen. */
export function VaneSettingsModal({ open, onClose, host, port, onHostChange, onPortChange, onConnect, status }: Props) {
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

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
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
      </div>
    </div>
  );
}
