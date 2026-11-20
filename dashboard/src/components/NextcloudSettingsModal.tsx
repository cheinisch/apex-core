import { useState } from 'react';
import { api } from '../lib/api';
import type { NextcloudStatus } from '../lib/types';

export type NextcloudFeedback = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  status: NextcloudStatus;
  onChanged: () => void;
}

/** Nextcloud verbinden (CalDAV): Adresse, Benutzer und App-Passwort eintragen, Verbindung prüfen. */
export function NextcloudSettingsModal({ open, onClose, status, onChanged }: Props) {
  const [url, setUrl] = useState(status.url);
  const [username, setUsername] = useState(status.username);
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<NextcloudFeedback>({ kind: 'idle' });
  if (!open) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setFeedback({ kind: 'loading', text: 'Prüfe Zugangsdaten …' });
    try {
      const r = await api.connectNextcloud({ url: url.trim(), username: username.trim(), password });
      setPassword('');
      setFeedback({ kind: 'ok', text: `Verbunden · ${r.calendars.length} Kalender gefunden` });
      onChanged();
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  async function test() {
    setFeedback({ kind: 'loading', text: 'Teste …' });
    try {
      const r = await api.testNextcloud();
      setFeedback({ kind: 'ok', text: `Verbindung funktioniert · ${r.calendars.length} Kalender` });
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  async function disconnect() {
    await api.disconnectNextcloud();
    setFeedback({ kind: 'idle' });
    setPassword('');
    onChanged();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Nextcloud</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="nc-url">Adresse</label>
          <input id="nc-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://cloud.example.de" />
          <label className="label" htmlFor="nc-user">Benutzername</label>
          <input id="nc-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          <label className="label" htmlFor="nc-pass">App-Passwort</label>
          <input
            id="nc-pass"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={status.configured ? 'gespeichert – zum Ersetzen neu eingeben' : ''}
          />
          <div className="hint">
            Das App-Passwort erstellst du in Nextcloud unter Einstellungen → Sicherheit. Es wird im Core gespeichert und
            nicht an den Browser ausgegeben. Termine und Aufgaben werden über CalDAV gelesen und angelegt.
          </div>
          <div className="field-row">
            <button type="submit" className="btn" disabled={!url.trim() || !username.trim() || !password.trim() || feedback.kind === 'loading'}>
              Verbinden
            </button>
          </div>
        </form>

        {feedback.text && (
          <div className={`status ${feedback.kind}`}>
            <span className={`dot ${feedback.kind === 'ok' ? 'ok' : feedback.kind === 'error' ? 'err' : 'warn'}`} />
            {feedback.text}
          </div>
        )}

        {status.configured && (
          <div className="field">
            <div className="hint">Verbunden als {status.username} · {status.url}</div>
            <div className="field-row">
              <button type="button" className="btn" onClick={test}>Verbindung testen</button>
              <button type="button" className="btn" onClick={disconnect}>Trennen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
