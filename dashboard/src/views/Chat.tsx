import { useEffect, useRef, useState } from 'react';
import { useChat } from '../lib/useChat';
import { ChatControls } from '../components/ChatControls';
import type { CoreState } from '../lib/types';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: 'short' });

/** Eigene Seite für ein vollwertiges Gespräch mit Apex, mit Historie zum Fortsetzen, Umbenennen und Löschen alter Unterhaltungen. */
export function ChatPage({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const {
    log, text, setText, busy, submit, stop,
    conversationId, conversations, refreshConversations, loadConversation, startNew,
    renameConversation, removeConversation,
    settings,
  } = useChat(onState);
  const listRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);

  function commitEdit() {
    if (editing) void renameConversation(editing.id, editing.value);
    setEditing(null);
  }

  function remove(id: string) {
    if (confirm('Unterhaltung wirklich löschen?')) void removeConversation(id);
  }

  useEffect(() => {
    refreshConversations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [log]);

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div className="label">Gespräch</div>
        <h1>Chat</h1>
      </header>
      <div className="chat-shell">
        <aside className="chat-sidebar">
          <button className="btn chat-new" onClick={startNew}>+ Neues Gespräch</button>
          <div className="chat-history">
            {conversations === null && <div className="empty">Lädt …</div>}
            {conversations?.length === 0 && <div className="empty">Noch keine Unterhaltungen.</div>}
            {conversations?.map((c) => (
              <div key={c.id} className={`chat-history-item ${c.id === conversationId ? 'on' : ''}`}>
                {editing?.id === c.id ? (
                  <input
                    className="chat-history-edit"
                    autoFocus
                    value={editing.value}
                    onChange={(e) => setEditing({ id: c.id, value: e.target.value })}
                    onBlur={commitEdit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitEdit();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                ) : (
                  <button className="chat-history-open" onClick={() => loadConversation(c.id)}>
                    <span className="title">{c.title || 'Neues Gespräch'}</span>
                    <span className="mono muted">{day(c.createdAt)}</span>
                  </button>
                )}
                {editing?.id !== c.id && (
                  <div className="chat-history-actions">
                    <button type="button" className="icon-btn" aria-label="Umbenennen" title="Umbenennen" onClick={() => setEditing({ id: c.id, value: c.title })}>✎</button>
                    <button type="button" className="icon-btn" aria-label="Löschen" title="Löschen" onClick={() => remove(c.id)}>✕</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </aside>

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
          <ChatControls settings={settings} onOpenSettings={onOpenSettings} />
        </div>
      </div>
    </div>
  );
}
