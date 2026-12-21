import { useEffect, useRef, useState } from 'react';
import { useChat } from '../lib/useChat';
import { assistantName } from '../lib/settings';
import { Markdown, type CodeBlockData } from '../lib/markdown';
import { CodeAside } from './CodeAside';
import { ChatControls } from './ChatControls';
import { DictateButton } from './DictateButton';
import { SpeakButton, VoiceChatButton, VoiceChatStatus } from './VoiceChatControls';
import { setVoiceTarget, stopVoiceChat } from '../lib/voiceChat';
import type { CoreState } from '../lib/types';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Kompaktes Gesprächs-Widget in der Übersicht. Voller Chat mit Historie unter /chat. */
export function Chat({ onState, onOpenSettings }: { onState: (s: CoreState) => void; onOpenSettings: () => void }) {
  const [openCode, setOpenCode] = useState<CodeBlockData | null>(null);
  const { log, text, setText, busy, submit, ask, stop, startNew, settings } = useChat(onState);
  const listRef = useRef<HTMLDivElement>(null);
  // Beim Verlassen der Ansicht Mikrofon und Wiedergabe beenden.
  useEffect(() => stopVoiceChat, []);
  // Das große Mikrofon in der Leiste spricht mit diesem Chat und liest die Antwort vor.
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    setVoiceTarget((t, onText) => askRef.current(t, onText));
    return () => setVoiceTarget(null);
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [log]);

  return (
    <div className="bl">
      <div className="chat-head">
        <span className="label">Gespräch</span>
        {log.length > 0 && <button className="link" onClick={startNew}>Neu</button>}
      </div>
      <div className="chat-log" ref={listRef}>
        {log.length === 0 && <div className="msg"><div className="txt muted">Noch nichts gefragt.</div></div>}
        {log.map((m) => (
          <div key={m.id} className={`msg ${m.from === 'apex' ? 'bot' : m.from === 'error' ? 'err' : ''}`}>
            <div className="who">{m.from === 'user' ? 'Du' : m.from === 'error' ? 'Fehler' : assistantName(settings)} · {time(m.at)}{m.from === 'apex' && m.id !== 'live' && m.text && <SpeakButton text={m.text} />}</div>
            {m.thinking && <div className="thinking" aria-live="off"><span className="typing"><i /><i /><i /></span> Denkt nach …<div className="thinking-text">{m.thinking}</div></div>}
            <div className={`txt${m.from === 'apex' ? ' md-host' : ''}`}>{m.text ? (m.from === 'apex' ? <Markdown text={m.text} onOpenCode={setOpenCode} /> : m.text) : m.thinking ? null : <span className="typing"><i /><i /><i /></span>}</div>
          </div>
        ))}
      </div>
      <form className="input" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Frag ${assistantName(settings)} … oder /neu`} disabled={busy} />
        <DictateButton />
        <VoiceChatButton ask={ask} />
        {busy ? (
          <button type="button" onClick={stop} aria-label="Stoppen">■</button>
        ) : (
          <button type="submit" aria-label="Senden">➜</button>
        )}
      </form>
      <VoiceChatStatus />
      {openCode && <CodeAside block={openCode} onClose={() => setOpenCode(null)} />}
      <ChatControls settings={settings} onOpenSettings={onOpenSettings} />
    </div>
  );
}
