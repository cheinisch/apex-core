import { useState } from 'react';
import { api } from '../lib/api';
import type { ChatMessage, CoreState } from '../lib/types';

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

export function Chat({ onState }: { onState: (s: CoreState) => void }) {
  const [log, setLog] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = text.trim();
    if (!v) return;
    setText('');
    setLog((l) => [...l, { id: crypto.randomUUID(), from: 'user' as const, text: v, at: new Date().toISOString() }].slice(-4));
    onState('thinking');
    const reply = await api.send(v);
    setLog((l) => [...l, reply].slice(-4));
    onState('standby');
  }

  return (
    <div className="bl">
      <div className="label">Gespräch</div>
      {log.length === 0 && <div className="msg"><div className="txt muted">Noch nichts gefragt.</div></div>}
      {log.map((m) => (
        <div key={m.id} className={`msg ${m.from === 'apex' ? 'bot' : ''}`}>
          <div className="who">{m.from === 'apex' ? 'Apex' : 'Du'} · {time(m.at)}</div>
          <div className="txt">{m.text}</div>
        </div>
      ))}
      <form className="input" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Frag Apex … oder /hilfe" />
        <button type="submit" aria-label="Senden">➜</button>
      </form>
    </div>
  );
}
