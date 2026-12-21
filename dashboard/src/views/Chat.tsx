import { useEffect, useRef, useState } from 'react';
import { useChat } from '../lib/useChat';
import { assistantName } from '../lib/settings';
import { Markdown, type CodeBlockData } from '../lib/markdown';
import { CodeAside } from '../components/CodeAside';
import { ChatControls } from '../components/ChatControls';
import { DictateButton } from '../components/DictateButton';
import { SpeakButton, VoiceChatButton, VoiceChatStatus } from '../components/VoiceChatControls';
import { stopVoiceChat } from '../lib/voiceChat';
import type { Conversation, CoreState, Project } from '../lib/types';
import { api } from '../lib/api';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: 'short' });

/** Eigene Seite für ein vollwertiges Gespräch mit Apex, mit Historie zum Fortsetzen, Umbenennen und Löschen alter Unterhaltungen. */
export function ChatPage({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const [openCode, setOpenCode] = useState<CodeBlockData | null>(null);
  const {
    log, text, setText, busy, submit, ask, stop,
    conversationId, conversations, refreshConversations, loadConversation, startNew,
    renameConversation, removeConversation,
    settings,
  } = useChat(onState);
  const listRef = useRef<HTMLDivElement>(null);
  // Beim Verlassen der Ansicht Mikrofon und Wiedergabe beenden.
  useEffect(() => stopVoiceChat, []);
  const menuRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [query, setQuery] = useState('');
  // Auf schmalen Bildschirmen startet die Seitenleiste eingeklappt und schließt nach der Auswahl.
  const narrow = () => window.matchMedia('(max-width: 1050px)').matches;
  const [sidebarOpen, setSidebarOpen] = useState(() => !narrow());
  const pick = (id: string) => {
    void loadConversation(id);
    if (narrow()) setSidebarOpen(false);
  };

  useEffect(() => { api.projects().then(setProjects); }, []);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const NONE = '__none';
  const PREVIEW = 4;

  async function assignProject(id: string, projectId: string | null) {
    setMenuFor(null);
    await api.setConversationProject(id, projectId);
    await refreshConversations();
  }

  const knownProjects = new Set(projects.map((p) => p.id));
  const q = query.trim().toLocaleLowerCase('de-DE');
  const chatsIn = (key: string): Conversation[] =>
    (conversations ?? []).filter((c) =>
      (key === NONE ? !c.projectId || !knownProjects.has(c.projectId) : c.projectId === key) &&
      (!q || (c.title || 'Neues Gespräch').toLocaleLowerCase('de-DE').includes(q)),
    );

  const renderItem = (c: Conversation) => (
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
        <button className="chat-history-open" onClick={() => pick(c.id)}>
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
              {projects.length > 0 && <div className="chat-menu-sep">Projekt</div>}
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={c.projectId === p.id ? 'on' : ''}
                  onClick={() => void assignProject(c.id, p.id)}
                >
                  {c.projectId === p.id ? '✓ ' : ''}{p.name}
                </button>
              ))}
              {c.projectId && <button type="button" onClick={() => void assignProject(c.id, null)}>Aus Projekt lösen</button>}
              <button type="button" className="danger" onClick={() => { setMenuFor(null); remove(c.id); }}>Löschen</button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderGroup = (key: string, label: string) => {
    const items = chatsIn(key);
    const open = openGroups[key] !== false;
    const all = showAll[key] === true;
    return (
      <div key={key} className="chat-group">
        <button
          type="button"
          className="chat-group-head"
          onClick={() => setOpenGroups((g) => ({ ...g, [key]: !open }))}
        >
          <span className="chat-group-caret">{open ? '▾' : '▸'}</span>
          <span className="title">{label}</span>
          <span className="mono muted">{items.length}</span>
        </button>
        {open && (
          <>
            {(all ? items : items.slice(0, PREVIEW)).map(renderItem)}
            {items.length === 0 && <div className="chat-group-empty">Keine Chats</div>}
            {items.length > PREVIEW && (
              <button
                type="button"
                className="chat-group-more"
                onClick={() => setShowAll((a) => ({ ...a, [key]: !all }))}
              >
                {all ? 'Weniger anzeigen' : 'Alle anzeigen'}
              </button>
            )}
          </>
        )}
      </div>
    );
  };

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

  const inputBox = (
    <div className="chat-box">
      <form className="chat-box-form" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Frag ${assistantName(settings)} … oder /neu`} disabled={busy} autoFocus />
        <DictateButton />
        <VoiceChatButton ask={ask} />
        {busy ? (
          <button type="button" onClick={stop} aria-label="Stoppen">■</button>
        ) : (
          <button type="submit" aria-label="Senden">➜</button>
        )}
      </form>
      <VoiceChatStatus />
      <ChatControls settings={settings} onOpenSettings={onOpenSettings} />
    </div>
  );

  return (
    <div className="page chat-page">
      <header className="page-head chat-head">
        <div>
          <div className="label">Gespräch</div>
          <h1>Chat</h1>
        </div>
        <button type="button" className="chat-toggle" onClick={() => setSidebarOpen((o) => !o)} aria-expanded={sidebarOpen} aria-label={sidebarOpen ? 'Chats ausblenden' : 'Chats'} title={sidebarOpen ? 'Chats ausblenden' : 'Chats'}>
          <svg className="chat-toggle-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
          <span className="chat-toggle-text">{sidebarOpen ? 'Chats ausblenden' : 'Chats'}</span>
        </button>
      </header>
      <div className={`chat-shell${sidebarOpen ? '' : ' chat-shell--closed'}`}>
        <aside className="chat-sidebar">
          <div className="chat-sidebar-brand">{assistantName(settings)}</div>
          <label className="chat-search">
            <span aria-hidden="true">⌕</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Suchen" aria-label="Gespräche suchen" />
          </label>
          <button type="button" className="chat-new-row" onClick={startNew}>
            <span aria-hidden="true">+</span> Neu
          </button>
          <div className="chat-history">
            {conversations === null && <div className="empty">Lädt …</div>}
            {conversations && (
              <>
                {projects.length > 0 && <div className="label chat-section">Projekte</div>}
                {projects.map((p) => renderGroup(p.id, p.name))}
                <div className="label chat-section">Chats</div>
                {renderGroup(NONE, 'Ohne Projekt')}
              </>
            )}
          </div>
          <button type="button" className="chat-sidebar-foot" onClick={onOpenSettings}>Einstellungen</button>
        </aside>

        <div className={`chat-full${log.length === 0 ? ' chat-full--empty' : ''}`}>
          {log.length === 0 ? (
            <div className="chat-welcome">
              <h2 className="chat-welcome-title">Womit kann ich dir helfen?</h2>
              {inputBox}
              {(conversations ?? []).length > 0 && (
                <div className="chat-recent">
                  <div className="label">Zuletzt</div>
                  {(conversations ?? []).slice(0, 3).map((c) => (
                    <button key={c.id} type="button" className="chat-recent-item" onClick={() => pick(c.id)}>
                      <span className="title">{c.title || 'Neues Gespräch'}</span>
                      <span className="mono muted">{day(c.createdAt)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="chat-log" ref={listRef}>
                {log.map((m) => (
                  <div key={m.id} className={`msg ${m.from === 'apex' ? 'bot' : m.from === 'error' ? 'err' : ''}`}>
                    <div className="who">{m.from === 'user' ? 'Du' : m.from === 'error' ? 'Fehler' : assistantName(settings)} · {time(m.at)}{m.from === 'apex' && m.id !== 'live' && m.text && <SpeakButton text={m.text} />}</div>
                    <div className={`txt${m.from === 'apex' ? ' md-host' : ''}`}>{m.text ? (m.from === 'apex' ? <Markdown text={m.text} onOpenCode={setOpenCode} /> : m.text) : <span className="typing"><i /><i /><i /></span>}</div>
                  </div>
                ))}
              </div>
              {inputBox}
            </>
          )}
        </div>
        {openCode && <CodeAside docked block={openCode} onClose={() => setOpenCode(null)} />}
      </div>
    </div>
  );
}
