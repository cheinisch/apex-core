import { useEffect, useRef, useState } from 'react';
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

/** Gespräch bleibt erhalten, solange die Seite offen ist (auch beim Wechsel zwischen Widget und /chat). */
let history: ChatMsg[] = [];
let historyConvId: string | null = null;

const toMsg = (m: { id: string; role: string; content: string; createdAt: string }): ChatMsg => ({
  id: m.id,
  from: m.role === 'assistant' ? 'apex' : m.role === 'error' ? 'error' : 'user',
  text: m.content,
  at: m.createdAt,
});

/** Gemeinsame Chat-Logik für das Übersichts-Widget und die /chat-Seite mit Verlauf. */
export function useChat(onState?: (s: CoreState) => void) {
  const settings = useSettings();
  const [log, setLog] = useState<ChatMsg[]>(history);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [conversationId, setConversationIdState] = useState<string | null>(historyConvId);
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const convId = useRef<string | null>(historyConvId);
  const titled = useRef(false);

  function setConversationId(id: string | null) {
    convId.current = id;
    historyConvId = id;
    setConversationIdState(id);
    if (id) localStorage.setItem(CONV_KEY, id);
    else localStorage.removeItem(CONV_KEY);
  }

  async function refreshConversations() {
    setConversations(await api.conversations());
  }

  async function loadConversation(id: string) {
    abort.current?.abort();
    setBusy(false);
    setConversationId(id);
    const past = await api.messages(id);
    titled.current = past.length > 0;
    setLog(past.map(toMsg));
  }

  async function startNew() {
    abort.current?.abort();
    setBusy(false);
    setLog([]);
    titled.current = false;
    const conv = await api.createConversation();
    setConversationId(conv ? conv.id : null);
    if (conv) setConversations((list) => (list ? [conv, ...list] : list));
  }

  // Beim ersten Laden: letzte Unterhaltung fortsetzen oder neu anlegen.
  useEffect(() => {
    (async () => {
      const id = localStorage.getItem(CONV_KEY);
      if (id) await loadConversation(id);
      else await startNew();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    history = log;
  }, [log]);

  useEffect(() => () => abort.current?.abort(), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v || busy) return;
    if (v === '/neu' || v === '/clear') {
      setText('');
      return startNew();
    }
    if (!settings.model) {
      setLog((l) => [...l, { id: crypto.randomUUID(), from: 'error', text: 'Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren.', at: new Date().toISOString() }]);
      return;
    }

    setText('');
    const user: ChatMsg = { id: crypto.randomUUID(), from: 'user', text: v, at: new Date().toISOString() };
    const reply: ChatMsg = { id: crypto.randomUUID(), from: 'apex', text: '', at: new Date().toISOString() };
    const convo = [...log.filter((m) => m.from !== 'error'), user];
    setLog([...log, user, reply]);
    setBusy(true);
    onState?.('thinking');
    setModelPhase(settings.thinking ? 'thinking' : 'sending');
    void refreshModelStatus(settings.ollamaUrl);
    if (convId.current) void api.saveMessage(convId.current, 'user', v);

    // Erste Nachricht eines Gesprächs: aus der Frage einen passenden Titel erzeugen und speichern.
    if (!titled.current && convId.current) {
      titled.current = true;
      const cid = convId.current;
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

    abort.current = new AbortController();
    let first = true;
    let full = '';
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
              setLog((l) => l.map((m) => (m.id === reply.id ? { ...m, text: m.text + tok } : m)));
            },
            abort.current.signal,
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
        setLog((l) => l.map((m) => (m.id === reply.id ? { ...m, text: `${m.text}${m.text ? '\n\n' : ''}🔧 ${names} …` } : m)));

        const toolResults: OllamaMessage[] = [];
        for (const call of result.toolCalls) {
          toolResults.push({ role: 'tool', content: await runTool(call.function.name, call.function.arguments) });
        }
        convoMessages = [...convoMessages, { role: 'assistant', content: roundText, tool_calls: result.toolCalls }, ...toolResults];
      }
      if (!resolved) {
        setLog((l) => [...l, { id: crypto.randomUUID(), from: 'error', text: 'Zu viele Werkzeugaufrufe in Folge – abgebrochen.', at: new Date().toISOString() }]);
      }
      if (full && convId.current) void api.saveMessage(convId.current, 'assistant', full, settings.model);
    } catch (err) {
      const message = (err as Error).message;
      setLog((l) => [...l.filter((m) => m.id !== reply.id || m.text), { id: crypto.randomUUID(), from: 'error', text: message, at: new Date().toISOString() }]);
      if (convId.current) void api.saveMessage(convId.current, 'error', message);
    } finally {
      setBusy(false);
      onState?.('standby');
      setModelPhase('idle');
      void refreshModelStatus(settings.ollamaUrl);
    }
  }

  function stop() {
    abort.current?.abort();
  }

  async function renameConversation(id: string, title: string) {
    const t = title.trim();
    if (!t) return;
    const updated = await api.updateConversationTitle(id, t);
    if (updated) {
      titled.current = titled.current || id === convId.current; // manuell benannt: nicht mehr automatisch überschreiben
      setConversations((list) => list?.map((c) => (c.id === id ? updated : c)) ?? list);
    }
  }

  async function removeConversation(id: string) {
    setConversations((list) => list?.filter((c) => c.id !== id) ?? list);
    await api.deleteConversation(id);
    if (id === convId.current) await startNew();
  }

  return {
    log, text, setText, busy, submit, stop,
    conversationId, conversations, refreshConversations, loadConversation, startNew,
    renameConversation, removeConversation,
    settings,
  };
}
