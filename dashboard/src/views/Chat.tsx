import { useEffect, useRef } from 'react';
import { useChat } from '../lib/useChat';
import type { CoreState } from '../lib/types';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Eigene Seite für ein vollwertiges Gespräch mit Apex. Teilt sich den Verlauf mit dem Widget in der Übersicht. */
export function ChatPage({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const { log, text, setText, busy, submit, stop, clear, settings } = useChat(onState);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [log]);

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div className="label">Gespräch</div>
        <h1>Chat</h1>
      </header>
      <div className="chat-full">
        <div className="chat-log" ref={listRef}>
          {log.length === 0 && <div className="msg"><div className="txt muted">Noch nichts gefragt.</div></div>}
          {log.map((m) => (
            <div key={m.id} className={`msg ${m.from === 'apex' ? 'bot' : m.from === 'error' ? 'err' : ''}`}>
              <div className="who">{m.from === 'user' ? 'Du' : m.from === 'error' ? 'Fehler' : 'Apex'} · {time(m.at)}</div>
              <div className="txt">{m.text || <span className="typing"><i /><i /><i /></span>}</div>
            </div>
          ))}
        </div>
        <form className="input" onSubmit={submit}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Frag Apex … oder /neu" disabled={busy} autoFocus />
          {busy ? (
            <button type="button" onClick={stop} aria-label="Stoppen">■</button>
          ) : (
            <button type="submit" aria-label="Senden">➜</button>
          )}
        </form>
        <div className="chat-full-foot">
          {log.length > 0 && <button className="link" onClick={clear}>Neues Gespräch</button>}
          <button className="model-line" onClick={onOpenSettings}>
            <span className={`dot ${settings.model ? 'ok' : 'warn'}`} />
            <span className="label">Modell</span>
            <span>{settings.model || 'keins gewählt'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
