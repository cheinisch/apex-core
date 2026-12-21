import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';
import { defaultTestSentence } from './VoiceboxSettingsModal';
import type { TtsProfile } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
  onChanged: () => void;
}

/** OpenAI-kompatible Sprachausgabe: Adresse, optionaler API-Schlüssel, Modell, Stimme und Testsatz. */
export function OpenAiTtsSettingsModal({ open, onClose, s, onChanged }: Props) {
  const [url, setUrl] = useState('');
  const [model, setModel] = useState('');
  const [voice, setVoice] = useState('');
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [voices, setVoices] = useState<TtsProfile[]>([]);
  const [conn, setConn] = useState<{ kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  function stopAudio() {
    const a = audioRef.current;
    if (!a) return;
    a.pause();
    URL.revokeObjectURL(a.src);
    audioRef.current = null;
  }

  async function check() {
    setConn({ kind: 'loading', text: 'Prüft …' });
    try {
      const v = await api.ttsStatus('openai');
      setVoices(v.profiles);
      setConn({ kind: 'ok', text: v.profiles.length ? `Verbunden · ${v.profiles.length} Stimmen` : 'Verbunden' });
    } catch (e) {
      setVoices([]);
      setConn({ kind: 'error', text: (e as Error).message });
    }
    void api.openaiTtsKey().then((k) => setHasKey(k.hasKey), () => setHasKey(false));
  }

  useEffect(() => {
    if (!open) return;
    setUrl(s.openaiTtsUrl);
    setModel(s.openaiTtsModel);
    setVoice(s.openaiTtsVoice);
    setText(defaultTestSentence(s));
    setKey('');
    setVoices([]);
    setResult(null);
    setConn({ kind: 'idle' });
    if (s.openaiTtsUrl) void check();
    return stopAudio;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    const u = url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/]/i.test(u)) {
      setConn({ kind: 'error', text: 'Die Adresse muss mit http:// oder https:// beginnen.' });
      return;
    }
    setUrl(u);
    await saveSettings({ openaiTtsUrl: u, openaiTtsModel: model.trim(), openaiTtsVoice: voice.trim() });
    try {
      if (key.trim()) await api.openaiTtsSaveKey(key.trim());
      setKey('');
    } catch (err) {
      setConn({ kind: 'error', text: (err as Error).message });
      return;
    }
    await check();
    onChanged();
  }

  async function removeKey() {
    await api.openaiTtsDeleteKey();
    await check();
    onChanged();
  }

  async function play() {
    stopAudio();
    setResult(null);
    setBusy(true);
    try {
      await saveSettings({ openaiTtsModel: model.trim(), openaiTtsVoice: voice.trim() });
      const { audio, run } = await api.ttsSpeak('openai', text.trim(), voice.trim());
      const a = new Audio(URL.createObjectURL(audio));
      audioRef.current = a;
      a.onended = stopAudio;
      await a.play();
      setResult({ kind: 'ok', text: `Erzeugt in ${(run.genMs / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s` });
    } catch (e) {
      setResult({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const dotKind = conn.kind === 'ok' ? 'ok' : conn.kind === 'error' ? 'err' : 'warn';

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>OpenAI-kompatible Sprachausgabe</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="oa-url">Basisadresse</label>
          <input id="oa-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://172.16.2.30:8080/v1" />
          <label className="label" htmlFor="oa-key">API-Schlüssel (optional)</label>
          <input id="oa-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={hasKey ? 'gespeichert – leer lassen, um ihn zu behalten' : 'nur falls der Server einen verlangt'} />
          <div className="field-row">
            <button type="submit" className="btn">{conn.kind === 'loading' ? 'Prüft …' : 'Verbinden'}</button>
            {hasKey && <button type="button" className="btn" onClick={() => void removeKey()}>Schlüssel entfernen</button>}
          </div>
          <div className="hint">Die Adresse nutzt der Apex-Core, nicht der Browser. Der Schlüssel wird verschlüsselt im Core gespeichert.</div>
          {conn.text && <div className={`status ${conn.kind}`}><span className={`dot ${dotKind}`} />{conn.text}</div>}
        </form>

        <div className="field">
          <label className="label" htmlFor="oa-model">Modell</label>
          <input id="oa-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="phonon" />
          <label className="label" htmlFor="oa-voice">Stimme</label>
          <input id="oa-voice" list="oa-voices" value={voice} onChange={(e) => setVoice(e.target.value)} placeholder="Svea" />
          <datalist id="oa-voices">
            {voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </datalist>
        </div>

        <div className="field">
          <label className="label" htmlFor="oa-text">Testsatz</label>
          <textarea id="oa-text" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="field-row">
            <button type="button" className="btn" disabled={!s.openaiTtsUrl || !model.trim() || !voice.trim() || !text.trim() || busy} onClick={() => void play()}>
              {busy ? 'Erzeugt …' : '▶ Abspielen'}
            </button>
            <button type="button" className="btn" disabled={text === defaultTestSentence(s)} onClick={() => setText(defaultTestSentence(s))}>Zurücksetzen</button>
          </div>
          {result && <div className={`status ${result.kind}`}><span className={`dot ${result.kind === 'ok' ? 'ok' : 'err'}`} />{result.text}</div>}
        </div>
      </div>
    </div>
  );
}
