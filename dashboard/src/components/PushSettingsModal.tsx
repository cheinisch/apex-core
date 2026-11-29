import { useState } from 'react';
import type { PushStatus } from '../lib/types';

export type PushFeedback = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  status: PushStatus;
  feedback: PushFeedback;
  onConnect: (serviceAccount: string) => void;
  onTest: () => void;
  onDisconnect: () => void;
}

/** Push für die Android-App: Firebase-Schlüssel (Service-Account-JSON) einfügen, Testnachricht senden. */
export function PushSettingsModal({ open, onClose, status, feedback, onConnect, onTest, onDisconnect }: Props) {
  const [key, setKey] = useState('');
  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Push (Android-App)</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        {status.keyMissing && (
          <div className="status error">
            <span className="dot err" />
            Im Core fehlt APEX_SECRET_KEY (in .env setzen). Ohne ihn speichert Apex keine Schlüssel.
          </div>
        )}

        <form
          className="field"
          onSubmit={(e) => {
            e.preventDefault();
            onConnect(key.trim());
            setKey('');
          }}
        >
          <label className="label" htmlFor="push-key">Firebase-Schlüssel (JSON)</label>
          <textarea
            id="push-key"
            rows={6}
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={status.configured ? 'gespeichert – zum Ersetzen neu einfügen' : '{ "type": "service_account", … }'}
          />
          <div className="hint">
            Firebase-Konsole → Projekteinstellungen → Dienstkonten → „Neuen privaten Schlüssel generieren“, dann den
            Inhalt der Datei hier einfügen. Der Core prüft ihn bei Google und speichert ihn verschlüsselt; er wird nicht
            an den Browser ausgegeben.
          </div>
          <div className="field-row">
            <button type="submit" className="btn" disabled={!key.trim() || status.keyMissing || feedback.kind === 'loading'}>
              Speichern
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
            <div className="hint">
              Projekt {status.projectId} · {status.devices === 1 ? '1 Gerät' : `${status.devices} Geräte`} angemeldet
            </div>
            <div className="field-row">
              <button type="button" className="btn" onClick={onTest}>Testnachricht senden</button>
              <button type="button" className="btn" onClick={onDisconnect}>Entfernen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
