import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { MailStatus } from '../lib/types';

export type MailFeedback = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  status: MailStatus;
  onChanged: () => void;
}

/** Postfach per IMAP verbinden: Server, Zugang und Verschlüsselung eintragen, Verbindung prüfen. */
export function MailSettingsModal({ open, onClose, status, onChanged }: Props) {
  const [host, setHost] = useState(status.host);
  const [port, setPort] = useState(String(status.port));
  const [ssl, setSsl] = useState(status.ssl);
  const [username, setUsername] = useState(status.username);
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<MailFeedback>({ kind: 'idle' });

  useEffect(() => {
    if (!open) return;
    setHost(status.host);
    setPort(String(status.port));
    setSsl(status.ssl);
    setUsername(status.username);
    setPassword('');
  }, [open, status]);

  if (!open) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setFeedback({ kind: 'loading', text: 'Prüfe Zugangsdaten …' });
    try {
      const r = await api.connectMail({
        host: host.trim(),
        port: Number(port) || 993,
        ssl,
        username: username.trim(),
        password,
      });
      setPassword('');
      setFeedback({ kind: 'ok', text: `Verbunden · ${r.folders.length} Ordner gefunden` });
      onChanged();
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  async function disconnect() {
    await api.disconnectMail();
    setPassword('');
    setFeedback({ kind: 'idle' });
    onChanged();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Postfach (IMAP)</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="mail-host">Server und Port</label>
          <div className="field-row">
            <input id="mail-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.example.de" />
            <input id="mail-port" value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" style={{ flex: '0 0 110px' }} />
          </div>
          <div className="field-row" style={{ alignItems: 'center' }}>
            <input id="mail-ssl" type="checkbox" checked={ssl} onChange={(e) => setSsl(e.target.checked)} style={{ flex: '0 0 auto' }} />
            <label htmlFor="mail-ssl">Verschlüsselt (TLS, meist Port 993)</label>
          </div>
          <label className="label" htmlFor="mail-user">Benutzername</label>
          <div className="field-row">
            <input id="mail-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          </div>
          <label className="label" htmlFor="mail-pass">Passwort</label>
          <div className="field-row">
            <input
              id="mail-pass"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={status.configured ? 'gespeichert – zum Ersetzen neu eingeben' : ''}
            />
          </div>
          <div className="hint">
            Die Zugangsdaten werden im Core verschlüsselt gespeichert (Schlüssel aus `APEX_SECRET_KEY`) und nicht an den
            Browser ausgegeben. Apex liest nur; Nachrichten werden nicht als gelesen markiert.
          </div>
          {status.keyMissing && (
            <div className="status small error"><span className="dot err" />APEX_SECRET_KEY ist im Core nicht gesetzt – speichern ist nicht möglich.</div>
          )}
          <div className="field-row">
            <button type="submit" className="btn" disabled={!host.trim() || !username.trim() || !password.trim() || feedback.kind === 'loading'}>
              Verbinden
            </button>
            {status.configured && (
              <button type="button" className="btn" onClick={disconnect}>Trennen</button>
            )}
          </div>
          {feedback.text && (
            <div className={`status ${feedback.kind}`}>
              <span className={`dot ${feedback.kind === 'ok' ? 'ok' : feedback.kind === 'error' ? 'err' : 'warn'}`} />
              {feedback.text}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
