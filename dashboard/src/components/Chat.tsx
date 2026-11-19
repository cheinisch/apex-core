import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { chat, type OllamaMessage } from '../lib/ollama';
import { useSettings } from '../lib/settings';
import type { CoreState } from '../lib/types';

interface Msg {
  id: string;
  from: 'user' | 'apex' | 'error';
  text: string;
  at: string;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const CONV_KEY = 'apex.conversationId';

/** Gespräch bleibt erhalten, solange die Seite offen ist (auch beim Wechsel der Ansicht). */
let history: Msg[] = [];

export function Chat({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const settings = useSettings();
  const [log, setLog] = useState<Msg[]>(history);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const convId = useRef<string | null>(null);

  // Beim ersten Laden: Unterhaltung im Core holen oder anlegen und ihren Verlauf nachladen.
  useEffect(() => {
    (async () => {
      let id = localStorage.getItem(CONV_KEY);
      if (!id) {
        const conv = await api.createConversation('Apex-Dashboard');
        if (conv) {
          id = conv.id;
          localStorage.setItem(CONV_KEY, id);
        }
      }
      if (!id) return; // kein Core erreichbar – Chat läuft trotzdem, nur ohne Verlauf
      convId.current = id;
      const past = await api.messages(id);
      if (past.length) {
        setLog(
          past.map((m) => ({
            id: m.id,
            from: m.role === 'assistant' ? 'apex' : m.role === 'error' ? 'error' : 'user',
            text: m.content,
            at: m.createdAt,
          })),
        );
      }
    })();
  }, []);

  useEffect(() => {
    history = log;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [log]);

  useEffect(() => () => abort.current?.abort(), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v || busy) return;
    if (v === '/neu' || v === '/clear') {
      setLog([]);
      return setText('');
    }
    if (!settings.model) {
      setLog((l) => [...l, { id: crypto.randomUUID(), from: 'error', text: 'Kein Modell gewählt – bitte in den Einstellungen festlegen.', at: new Date().toISOString() }]);
      return;
    }

    setText('');
    const user: Msg = { id: crypto.randomUUID(), from: 'user', text: v, at: new Date().toISOString() };
    const reply: Msg = { id: crypto.randomUUID(), from: 'apex', text: '', at: new Date().toISOString() };
    const convo = [...log.filter((m) => m.from !== 'error'), user];
    setLog([...log, user, reply]);
    setBusy(true);
    onState('thinking');
    if (convId.current) void api.saveMessage(convId.current, 'user', v);

    const messages: OllamaMessage[] = [
      ...(settings.systemPrompt ? [{ role: 'system' as const, content: settings.systemPrompt }] : []),
      ...convo.map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text })),
    ];

    abort.current = new AbortController();
    let first = true;
    let full = '';
    try {
      await chat(settings.ollamaUrl, settings.model, messages, (tok) => {
        if (first) { onState('acting'); first = false; }
        full += tok;
        setLog((l) => l.map((m) => (m.id === reply.id ? { ...m, text: m.text + tok } : m)));
      }, abort.current.signal);
      if (full && convId.current) void api.saveMessage(convId.current, 'assistant', full, settings.model);
    } catch (err) {
      const message = (err as Error).message;
      setLog((l) => [...l.filter((m) => m.id !== reply.id || m.text), { id: crypto.randomUUID(), from: 'error', text: message, at: new Date().toISOString() }]);
      if (convId.current) void api.saveMessage(convId.current, 'error', message);
    } finally {
      setBusy(false);
      onState('standby');
    }
  }

  function stop() {
    abort.current?.abort();
  }

  return (
    <div className="bl">
      <div className="chat-head">
        <span className="label">Gespräch</span>
        {log.length > 0 && <button className="link" onClick={() => setLog([])}>Neu</button>}
      </div>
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
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Frag Apex … oder /neu" disabled={busy} />
        {busy ? (
          <button type="button" onClick={stop} aria-label="Stoppen">■</button>
        ) : (
          <button type="submit" aria-label="Senden">➜</button>
        )}
      </form>
      <button className="model-line" onClick={onOpenSettings}>
        <span className={`dot ${settings.model ? 'ok' : 'warn'}`} />
        <span className="label">Modell</span>
        <span>{settings.model || 'keins gewählt'}</span>
      </button>
    </div>
  );
}
