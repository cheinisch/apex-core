import { newId } from './id';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useDictatedText } from './dictation';
import { api } from './api';
import { locationFor } from './locationShare';
import { useSettings } from './settings';
import { refreshModelStatus, setModelPhase } from './modelStatus';
import type { OllamaState } from './ollama';
import type { Conversation, CoreState, StoredMessage } from './types';

export interface ChatMsg {
  id: string;
  from: 'user' | 'apex' | 'error';
  text: string;
  at: string;
  /** Denk-Text, nur solange die Antwort läuft und noch nichts geantwortet wurde. */
  thinking?: string;
}

const CONV_KEY = 'apex.conversationId';

/*
 * Der Chat läuft komplett im Core: Die Antwort entsteht dort als Hintergrund-Job und wird gespeichert,
 * auch wenn niemand zusieht. Dieses Modul ist nur der Zuschauer: Es hängt sich per Stream an das
 * Gespräch und zeigt den Stand. Zustand liegt im Modul (nicht im Komponenten-State), damit ein
 * Seitenwechsel nichts verliert. Ein Unmount beendet nur die Anzeige, nicht die Antwort.
 */
let stored: StoredMessage[] = [];
let liveText: string | null = null; // laufende Antwort; null = keine läuft
let liveAt = '';
let liveThinking = ''; // Denk-Text der laufenden Antwort; verschwindet, sobald die Antwort beginnt
let conversationId: string | null = null;
let answer = ''; // Text der laufenden Antwort ohne Werkzeug- und Hinweiszeilen (fürs Vorlesen)
let onAnswer: ((text: string) => void) | undefined;
let conversations: Conversation[] | null = null;
let stream: AbortController | null = null;
let stateSink: ((s: CoreState) => void) | undefined;

let view: ChatMsg[] = [];
const listeners = new Set<() => void>();

const toMsg = (m: StoredMessage): ChatMsg => ({
  id: m.id,
  from: m.role === 'assistant' ? 'apex' : m.role === 'error' ? 'error' : 'user',
  text: m.content,
  at: m.createdAt,
});

function commit() {
  view = liveText === null ? stored.map(toMsg) : [...stored.map(toMsg), { id: 'live', from: 'apex', text: liveText, at: liveAt, thinking: liveText === '' ? liveThinking : '' }];
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

function setStored(next: StoredMessage[]) {
  stored = next;
  commit();
}

function setLive(text: string | null) {
  if (text !== null && liveText === null) liveAt = new Date().toISOString();
  liveText = text;
  if (text === null || text !== '') liveThinking = '';
  commit();
}

/** Chat-ID aus der Adresse (/chat/<id>), sonst null. */
function urlChatId(): string | null {
  return location.pathname.match(/^\/chat\/([\w-]+)/)?.[1] ?? null;
}

/** Hält die Adresse auf der Chat-Seite beim aktuellen Gespräch; anderswo (Übersicht-Widget) bleibt sie unberührt. */
function syncUrl(id: string | null, push: boolean) {
  if (!location.pathname.startsWith('/chat')) return;
  const target = id ? `/chat/${id}` : '/chat';
  if (location.pathname === target) return;
  if (push) history.pushState(null, '', target);
  else history.replaceState(null, '', target);
}

/** Gespräch, das die Chat-Anzeige gerade gewählt hat (für die Anwesenheitsmeldung an den Core). */
export const activeConversationId = (): string | null => conversationId;

const convListeners = new Set<() => void>();
/** Ruft `cb` bei jedem Wechsel des Gesprächs auf. */
export function onConversationChange(cb: () => void): () => void {
  convListeners.add(cb);
  return () => {
    convListeners.delete(cb);
  };
}

function setConvId(id: string | null, push: boolean) {
  conversationId = id;
  convListeners.forEach((l) => l());
  if (id) localStorage.setItem(CONV_KEY, id);
  else localStorage.removeItem(CONV_KEY);
  syncUrl(id, push);
  commit();
}

async function reloadMessages(id: string) {
  const past = await api.messages(id);
  if (conversationId === id) setStored(past);
}

async function refreshConversations() {
  const list = await api.conversations();
  conversations = list;
  commit();
}

/** Hängt die Anzeige an das Gespräch: zuerst der Stand im Core, danach live. */
function attach(id: string) {
  stream?.abort();
  const ctrl = new AbortController();
  stream = ctrl;
  api
    .chatStream(id, ctrl.signal, (name, data) => {
      if (conversationId !== id) return;
      switch (name) {
        case 'snapshot':
          if (data.running) {
            liveThinking = String(data.thinking ?? '');
            setLive(String(data.text ?? ''));
            answer = String(data.text ?? '');
            onAnswer?.(answer);
            stateSink?.('thinking');
          } else {
            setLive(null);
            void reloadMessages(id);
          }
          break;
        case 'phase': {
          const phase = String(data.phase);
          setModelPhase(phase as OllamaState['phase']);
          stateSink?.(phase === 'answering' || phase === 'tools' ? 'acting' : 'thinking');
          break;
        }
        case 'thinking':
          liveThinking += String(data.text);
          commit();
          break;
        case 'token':
          setLive((liveText ?? '') + String(data.text));
          answer += String(data.text);
          onAnswer?.(answer);
          break;
        case 'notice':
          setLive(`${liveText ?? ''}${liveText ? '\n\n' : ''}ℹ ${String(data.message)}`);
          break;
        case 'tool':
          setLive(`${liveText ?? ''}${liveText ? '\n\n' : ''}🔧 ${String(data.names)} …`);
          break;
        case 'done':
          setLive(null);
          stateSink?.('standby');
          void reloadMessages(id);
          void refreshConversations();
          void refreshModelStatus();
          break;
      }
    })
    .then(() => {
      // Stream endete ohne `done` (z. B. Core neu gestartet): Anzeige nicht hängen lassen.
      if (!ctrl.signal.aborted && conversationId === id && liveText !== null) {
        setLive(null);
        stateSink?.('standby');
        void reloadMessages(id);
      }
    })
    .catch(() => {
      // Verbindung weg: nach kurzer Pause erneut anhängen, solange dasselbe Gespräch offen ist.
      if (!ctrl.signal.aborted && conversationId === id) setTimeout(() => attach(id), 2000);
    });
}

async function loadConversation(id: string, push: boolean) {
  setConvId(id, push);
  setStored([]);
  attach(id);
}

/** Neues Gespräch: nur leer öffnen. Angelegt wird es erst mit der ersten Nachricht, damit keine leeren Chats entstehen. */
async function startNew(push = true) {
  stream?.abort();
  stream = null;
  setLive(null);
  setStored([]);
  setConvId(null, push);
}

/** Gemeinsame Chat-Logik für das Übersichts-Widget und die /chat-Seite mit Verlauf. */
export function useChat(onState?: (s: CoreState) => void) {
  stateSink = onState;
  const settings = useSettings();
  const log = useSyncExternalStore(subscribe, () => view);
  const isBusy = useSyncExternalStore(subscribe, () => liveText !== null);
  const currentId = useSyncExternalStore(subscribe, () => conversationId);
  const convs = useSyncExternalStore(subscribe, () => conversations);
  const [text, setText] = useState('');
  useDictatedText(setText);

  // Nachrichten, die ohne laufende Antwort ins offene Gespräch kommen (geplante Aufträge und Nachrichten),
  // erscheinen so von selbst. Nur bei neuen Antworten übernehmen, damit lokale Fehlerzeilen stehen bleiben.
  useEffect(() => {
    const timer = setInterval(async () => {
      const id = conversationId;
      if (!id || liveText !== null || document.hidden) return;
      const before = stored;
      const past = await api.messages(id).catch(() => []);
      if (conversationId !== id || liveText !== null || stored !== before) return;
      if (past.some((m) => m.role === 'assistant' && !before.some((s) => s.id === m.id))) setStored(past);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // Beim Einhängen: ist das Gespräch schon angehängt, nichts tun. Sonst öffnet sich ein leerer Chat,
  // außer die Adresse nennt ein Gespräch (/chat/<id>, z. B. Lesezeichen). Die gemerkte ID wird nicht mehr
  // wiederhergestellt; die ID entsteht erst mit der ersten Nachricht.
  useEffect(() => {
    const id = urlChatId();
    if (id && id === conversationId) syncUrl(id, false);
    else if (id) void loadConversation(id, false);
    else void startNew(false);

    const onPop = () => {
      const u = urlChatId();
      if (u && u !== conversationId) void loadConversation(u, false);
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function fail(message: string) {
    setStored([...stored, { id: newId(), conversationId: conversationId ?? '', role: 'error', content: message, createdAt: new Date().toISOString() }]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v || liveText !== null) return;
    setText('');
    if (v === '/neu' || v === '/clear') return startNew();
    await send(v);
  }

  async function send(v: string) {
    // Gespräch erst mit der ersten Nachricht anlegen (leere Chats werden nicht gespeichert).
    let cid = conversationId;
    if (!cid) {
      const conv = await api.createConversation();
      if (!conv) return fail('Kein Gespräch – der Apex-Core ist nicht erreichbar.');
      conversations = [conv, ...(conversations ?? [])];
      setConvId(conv.id, true);
      cid = conv.id;
    }

    setStored([...stored, { id: newId(), conversationId: cid, role: 'user', content: v, createdAt: new Date().toISOString() }]);
    setLive('');
    stateSink?.('thinking');
    const position = await locationFor(v);
    try {
      await api.chatStart(cid, v, position);
    } catch (err) {
      // Das gemerkte Gespräch fehlt im Core (z. B. nach einem Neuaufbau): neu anlegen und einmal erneut senden.
      if ((err as Error).message === 'Unterhaltung nicht gefunden') {
        const conv = await api.createConversation();
        if (conv) {
          conversations = [conv, ...(conversations ?? [])];
          setConvId(conv.id, true);
          cid = conv.id;
          try {
            await api.chatStart(cid, v, position);
          } catch (retryErr) {
            setLive(null);
            stateSink?.('standby');
            return fail((retryErr as Error).message);
          }
          attach(cid);
          void refreshModelStatus();
          return;
        }
      }
      setLive(null);
      stateSink?.('standby');
      return fail((err as Error).message);
    }
    attach(cid);
    void refreshModelStatus();
  }

  /** Sendet eine Nachricht und wartet auf die fertige Antwort (für den Gesprächsmodus); `null` = keine. */
  async function ask(v: string, onText?: (text: string) => void): Promise<string | null> {
    if (liveText !== null) return null;
    answer = '';
    onAnswer = onText;
    try {
      const known = new Set(stored.map((m) => m.id));
      await send(v);
      const cid = conversationId;
      let idle = 0;
      while (conversationId === cid && idle < 50) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (liveText !== null) {
          idle = 0;
          continue;
        }
        const last = stored[stored.length - 1];
        if (last?.role === 'error') throw new Error(last.content);
        if (last?.role === 'assistant' && !known.has(last.id)) return last.content;
        idle++;
      }
      return null;
    } finally {
      onAnswer = undefined;
    }
  }

  function stop() {
    if (conversationId) void api.chatStop(conversationId);
  }

  async function renameConversation(id: string, title: string) {
    const t = title.trim();
    if (!t) return;
    const updated = await api.updateConversationTitle(id, t);
    if (updated) {
      conversations = conversations?.map((c) => (c.id === id ? updated : c)) ?? conversations;
      commit();
    }
  }

  async function removeConversation(id: string) {
    conversations = conversations?.filter((c) => c.id !== id) ?? conversations;
    commit();
    await api.deleteConversation(id);
    if (id === conversationId) await startNew();
  }

  return {
    log,
    text,
    setText,
    busy: isBusy,
    submit,
    ask,
    stop,
    conversationId: currentId,
    conversations: convs,
    refreshConversations,
    loadConversation: (id: string) => loadConversation(id, true),
    startNew: () => startNew(true),
    renameConversation,
    removeConversation,
    settings,
  };
}
