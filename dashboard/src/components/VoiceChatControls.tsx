import { useState } from 'react';
import { listenSupported, speak, stopSpeaking } from '../lib/speech';
import { startVoiceChat, stopVoiceChat, useVoiceError, useVoicePhase } from '../lib/voiceChat';

const LABEL = {
  off: '',
  listening: 'Ich höre zu …',
  transcribing: 'Erkenne …',
  waiting: 'Warte auf die Antwort …',
  speaking: 'Spricht … (antippen zum Unterbrechen)',
};

/** Knopf für den Gesprächsmodus neben dem Eingabefeld. */
export function VoiceChatButton({ ask }: { ask: (text: string) => Promise<string | null> }) {
  const on = useVoicePhase() !== 'off';
  if (!listenSupported()) return null;
  const label = on ? 'Gespräch beenden' : 'Gespräch führen';
  return (
    <button type="button" className={`dictate ${on ? 'on' : ''}`} onClick={() => (on ? stopVoiceChat() : void startVoiceChat(ask))} aria-label={label} title={label}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" />
      </svg>
    </button>
  );
}

/** Stand des Gesprächsmodus; beim Vorlesen lässt er sich hier unterbrechen. */
export function VoiceChatStatus() {
  const phase = useVoicePhase();
  const error = useVoiceError();
  if (phase === 'off') return error ? <div className="status small error"><span className="dot err" />{error}</div> : null;
  return (
    <button type="button" className="voice-status" disabled={phase !== 'speaking'} onClick={stopSpeaking} aria-live="polite">
      {LABEL[phase]}
    </button>
  );
}

/** „Vorlesen“ an einer Antwort. */
export function SpeakButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [message, setMessage] = useState('');
  async function toggle() {
    if (state === 'busy') return stopSpeaking();
    setState('busy');
    try {
      await speak(text);
      setState('idle');
    } catch (e) {
      setMessage((e as Error).message);
      setState('error');
    }
  }
  return (
    <button type="button" className="speak-btn" onClick={() => void toggle()} title={state === 'error' ? message : undefined}>
      {state === 'busy' ? '■ Stopp' : state === 'error' ? '⚠ Vorlesen' : '▶ Vorlesen'}
    </button>
  );
}
