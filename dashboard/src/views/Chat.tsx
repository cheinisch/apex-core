import { useEffect, useRef, useState } from 'react';
import { useChat } from '../lib/useChat';
import { Markdown, type CodeBlockData } from '../lib/markdown';
import { CodeAside } from '../components/CodeAside';
import { ChatControls } from '../components/ChatControls';
import type { CoreState, Project } from '../lib/types';
import { api } from '../lib/api';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: 'short' });

/** Eigene Seite für ein vollwertiges Gespräch mit Apex, mit Historie zum Fortsetzen, Umbenennen und Löschen alter Unterhaltungen. */
export function ChatPage({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const [openCode, setOpenCode] = useState<CodeBlockData | null>(null);
  const {
    log, text, setText, busy, submit, stop,
    conversationId, conversations, refreshConversations, loadConversation, startNew,
    renameConversation, removeConversation,
    settings,
  } = useChat(onState);
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => { api.projects().then(setProjects); }, []);

  const currentProject = conversations?.find((c) => c.id === conversationId)?.projectId ?? '';

  async function assignProject(value: string) {
    if (!conversationId) return;
    await api.setConversationProject(conversationId, value || null);
    await refreshConversations();
  }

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

  // Menü schließen, wenn woanders hin geklickt wird.
  useEffect(() => {
    if (!menuFor) return;
    function onDoc(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuFor(null);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [menuFor]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [log]);

  // Code-Panel gehört zum Gespräch: bei einem anderen Chat wieder schließen.
  useEffect(() => {
    setOpenCode(null);
  }, [conversationId]);

  return (
    <div className="page chat-page">
      <header className="page-head">
        <div className="label">Gespräch</div>
        <h1>Chat</h1>
      </header>
      <div className="chat-shell">
        <aside className="chat-sidebar">
          <button className="btn chat-new" onClick={startNew}>+ Neues Gespräch</button>
          {conversationId && (
            <select className="chat-project" value={currentProject} onChange={(e) => assignProject(e.target.value)} aria-label="Projekt des Gesprächs">
              <option value="">Kein Projekt</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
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
                  <div className="chat-history-menu">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Optionen"
                      title="Optionen"
                      onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}
                    >
                      ⋯
                    </button>
                    {menuFor === c.id && (
                      <div className="menu" ref={menuRef}>
                        <button type="button" onClick={() => { setEditing({ id: c.id, value: c.title }); setMenuFor(null); }}>Umbenennen</button>
                        <button type="button" className="danger" onClick={() => { setMenuFor(null); remove(c.id); }}>Löschen</button>
                      </div>
                    )}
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
                <div className={`txt${m.from === 'apex' ? ' md-host' : ''}`}>{m.text ? (m.from === 'apex' ? <Markdown text={m.text} onOpenCode={setOpenCode} /> : m.text) : <span className="typing"><i /><i /><i /></span>}</div>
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
        {openCode && <CodeAside docked block={openCode} onClose={() => setOpenCode(null)} />}
      </div>
    </div>
  );
}
