import { useState } from 'react';
import type { TelegramStatus } from '../lib/types';

export type TelegramFeedback = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  status: TelegramStatus;
  feedback: TelegramFeedback;
  onConnect: (token: string, chatId: string) => void;
  onTest: () => void;
  onDisconnect: () => void;
}

/** Telegram-Bot verbinden: Token und Chat-ID eintragen, Verbindung prüfen, Testnachricht senden. */
export function TelegramSettingsModal({ open, onClose, status, feedback, onConnect, onTest, onDisconnect }: Props) {
  const [token, setToken] = useState('');
  const [chatId, setChatId] = useState(status.chatId ?? '');
  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Telegram</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form
          className="field"
          onSubmit={(e) => {
            e.preventDefault();
            onConnect(token.trim(), chatId.trim());
            setToken('');
          }}
        >
          <label className="label" htmlFor="tg-token">Bot-Token</label>
          <input
            id="tg-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={status.configured ? 'gespeichert – zum Ersetzen neu eingeben' : '123456:ABC…'}
          />
          <label className="label" htmlFor="tg-chat">Chat-ID</label>
          <input id="tg-chat" value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="z. B. 123456789 oder @kanal" />
          <div className="hint">
            Den Token erstellst du bei @BotFather. Die Chat-ID ist die Zahl deines Chats mit dem Bot. Der Token bleibt im
            Core gespeichert und wird nicht an den Browser ausgegeben.
          </div>
          <div className="field-row">
            <button type="submit" className="btn" disabled={!token.trim() || !chatId.trim() || feedback.kind === 'loading'}>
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
            <div className="hint">Verbunden als @{status.botName ?? 'Bot'} · Chat {status.chatId}</div>
            <div className="field-row">
              <button type="button" className="btn" onClick={onTest}>Testnachricht senden</button>
              <button type="button" className="btn" onClick={onDisconnect}>Trennen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
