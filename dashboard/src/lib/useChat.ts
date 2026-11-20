import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api';
import { chat, suggestTitle, type OllamaMessage, type OllamaToolCall } from './ollama';
import { useSettings } from './settings';
import { refreshModelStatus, setModelPhase } from './modelStatus';
import { runTool, TOOLS } from './tools';
import type { Conversation, CoreState } from './types';

export interface ChatMsg {
  id: string;
  from: 'user' | 'apex' | 'error';
  text: string;
  at: string;
}

const CONV_KEY = 'apex.conversationId';

/*
 * Der Chat-Zustand liegt bewusst im Modul und nicht im Komponenten-State: Wechselt man von der
 * Übersicht nach /chat (oder zurück), wird die Komponente ausgehängt. Eine laufende Antwort soll
 * dabei weiterlaufen und in den Verlauf schreiben – deshalb wird beim Unmount nichts abgebrochen.
 * Abbruch gibt es nur durch den Stop-Knopf oder explizite Aktionen (neues Gespräch, anderes Gespräch).
 */
let history: ChatMsg[] = [];
let historyConvId: string | null = null;
let busy = false;
let titled = false;
let abort: AbortController | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const setHistory = (next: ChatMsg[]) => {
  history = next;
  emit();
};
const setBusy = (b: boolean) => {
  busy = b;
  emit();
};
const setConvId = (id: string | null) => {
  historyConvId = id;
  if (id) localStorage.setItem(CONV_KEY, id);
  else localStorage.removeItem(CONV_KEY);
  emit();
};

const toMsg = (m: { id: string; role: string; content: string; createdAt: string }): ChatMsg => ({
  id: m.id,
  from: m.role === 'assistant' ? 'apex' : m.role === 'error' ? 'error' : 'user',
  text: m.content,
  at: m.createdAt,
});

/** Gemeinsame Chat-Logik für das Übersichts-Widget und die /chat-Seite mit Verlauf. */
export function useChat(onState?: (s: CoreState) => void) {
  const settings = useSettings();
  const log = useSyncExternalStore(subscribe, () => history);
  const isBusy = useSyncExternalStore(subscribe, () => busy);
  const conversationId = useSyncExternalStore(subscribe, () => historyConvId);
  const [text, setText] = useState('');
  const [conversations, setConversations] = useState<Conversation[] | null>(null);

  async function refreshConversations() {
    setConversations(await api.conversations());
  }

  async function loadConversation(id: string) {
    abort?.abort();
    setBusy(false);
    setConvId(id);
    const past = await api.messages(id);
    titled = past.length > 0;
    setHistory(past.map(toMsg));
  }

  async function startNew() {
    abort?.abort();
    setBusy(false);
    setHistory([]);
    titled = false;
    const conv = await api.createConversation();
    setConvId(conv ? conv.id : null);
    if (conv) setConversations((list) => (list ? [conv, ...list] : list));
  }

  // Beim Einhängen: laufendes bzw. im Speicher gehaltenes Gespräch unverändert übernehmen,
  // sonst letzte Unterhaltung aus dem Core laden oder neu anlegen.
  useEffect(() => {
    (async () => {
      const id = localStorage.getItem(CONV_KEY);
      if (id && id === historyConvId && (history.length > 0 || busy)) return;
      if (id) await loadConversation(id);
      else await startNew();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v || busy) return;
    if (v === '/neu' || v === '/clear') {
      setText('');
      return startNew();
    }
    if (!settings.model) {
      setHistory([...history, { id: crypto.randomUUID(), from: 'error', text: 'Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren.', at: new Date().toISOString() }]);
      return;
    }

    setText('');
    const cid = historyConvId; // Speichern geht immer an das Gespräch, in dem die Frage gestellt wurde
    const user: ChatMsg = { id: crypto.randomUUID(), from: 'user', text: v, at: new Date().toISOString() };
    const reply: ChatMsg = { id: crypto.randomUUID(), from: 'apex', text: '', at: new Date().toISOString() };
    const convo = [...history.filter((m) => m.from !== 'error'), user];
    setHistory([...history, user, reply]);
    setBusy(true);
    onState?.('thinking');
    setModelPhase(settings.thinking ? 'thinking' : 'sending');
    void refreshModelStatus(settings.ollamaUrl);
    if (cid) void api.saveMessage(cid, 'user', v);

    // Erste Nachricht eines Gesprächs: aus der Frage einen passenden Titel erzeugen und speichern.
    if (!titled && cid) {
      titled = true;
      void (async () => {
        const generated = (await suggestTitle(settings.ollamaUrl, settings.model, v)) || v.slice(0, 60);
        const updated = await api.updateConversationTitle(cid, generated);
        if (updated) setConversations((list) => list?.map((c) => (c.id === cid ? updated : c)) ?? list);
      })();
    }

    const messages: OllamaMessage[] = [
      ...(settings.systemPrompt ? [{ role: 'system' as const, content: settings.systemPrompt }] : []),
      ...convo.map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text })),
    ];

    const controller = new AbortController();
    abort = controller;
    let first = true;
    let full = '';
    const patchReply = (fn: (t: string) => string) =>
      setHistory(history.map((m) => (m.id === reply.id ? { ...m, text: fn(m.text) } : m)));
    try {
      // Werkzeugaufrufe (Function Calling): bis zu 4 Runden Modell → Werkzeug → Modell.
      // Unterstützt das Modell keine Werkzeuge, meldet Ollama einen Fehler – dann ohne
      // Werkzeuge erneut versuchen, statt den Chat mit einer Fehlermeldung abzubrechen.
      let convoMessages: OllamaMessage[] = messages;
      let useTools = true;
      let resolved = false;
      for (let round = 0; round < 4; round++) {
        let roundText = '';
        let result: { toolCalls?: OllamaToolCall[] };
        try {
          result = await chat(
            settings.ollamaUrl,
            settings.model,
            convoMessages,
            (tok) => {
              if (first) {
                onState?.('acting');
                setModelPhase('answering');
                void refreshModelStatus(settings.ollamaUrl);
                first = false;
              }
              roundText += tok;
              full += tok;
              patchReply((t) => t + tok);
            },
            controller.signal,
            settings.thinking ? settings.effort : false,
            useTools ? TOOLS : undefined,
          );
        } catch (err) {
          if (useTools && /tool/i.test((err as Error).message)) {
            useTools = false;
            round -= 1; // diese Runde ohne Werkzeuge wiederholen, zählt nicht mit
            continue;
          }
          throw err;
        }
        if (!result.toolCalls?.length) { resolved = true; break; }

        const names = result.toolCalls.map((c) => c.function.name).join(', ');
        patchReply((t) => `${t}${t ? '\n\n' : ''}🔧 ${names} …`);

        const toolResults: OllamaMessage[] = [];
        for (const call of result.toolCalls) {
          toolResults.push({ role: 'tool', content: await runTool(call.function.name, call.function.arguments) });
        }
        convoMessages = [...convoMessages, { role: 'assistant', content: roundText, tool_calls: result.toolCalls }, ...toolResults];
      }
      if (!resolved) {
        setHistory([...history, { id: crypto.randomUUID(), from: 'error', text: 'Zu viele Werkzeugaufrufe in Folge – abgebrochen.', at: new Date().toISOString() }]);
      }
      if (full && cid) void api.saveMessage(cid, 'assistant', full, settings.model);
    } catch (err) {
      const message = (err as Error).message;
      setHistory([...history.filter((m) => m.id !== reply.id || m.text), { id: crypto.randomUUID(), from: 'error', text: message, at: new Date().toISOString() }]);
      if (cid) void api.saveMessage(cid, 'error', message);
    } finally {
      setBusy(false);
      onState?.('standby');
      setModelPhase('idle');
      void refreshModelStatus(settings.ollamaUrl);
    }
  }

  function stop() {
    abort?.abort();
  }

  async function renameConversation(id: string, title: string) {
    const t = title.trim();
    if (!t) return;
    const updated = await api.updateConversationTitle(id, t);
    if (updated) {
      titled = titled || id === historyConvId; // manuell benannt: nicht mehr automatisch überschreiben
      setConversations((list) => list?.map((c) => (c.id === id ? updated : c)) ?? list);
    }
  }

  async function removeConversation(id: string) {
    setConversations((list) => list?.filter((c) => c.id !== id) ?? list);
    await api.deleteConversation(id);
    if (id === historyConvId) await startNew();
  }

  return {
    log, text, setText, busy: isBusy, submit, stop,
    conversationId, conversations, refreshConversations, loadConversation, startNew,
    renameConversation, removeConversation,
    settings,
  };
}
