import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';
import { listen, unlockAudio } from '../lib/speech';

/** OpenAI-kompatible Spracherkennung: Adresse, Modell, optionaler API-Schlüssel und Mikrofontest. */
export function OpenAiSttSettingsModal({ open, onClose, s }: { open: boolean; onClose: () => void; s: Settings }) {
  const [url, setUrl] = useState('');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [recording, setRecording] = useState(false);
  const session = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(s.openaiSttUrl);
    setModel(s.openaiSttModel);
    setKey('');
    setResult(null);
    void api.openaiSttKey().then((k) => setHasKey(k.hasKey), () => setHasKey(false));
    return () => session.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const u = url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/]/i.test(u)) return setResult({ kind: 'error', text: 'Die Adresse muss mit http:// oder https:// beginnen.' });
    try {
      await saveSettings({ openaiSttUrl: u, openaiSttModel: model.trim() });
      if (key.trim()) setHasKey((await api.openaiSttSaveKey(key.trim())).hasKey);
      setKey('');
      setResult({ kind: 'ok', text: 'Gespeichert' });
    } catch (err) {
      setResult({ kind: 'error', text: (err as Error).message });
    }
  }

  async function test() {
    if (recording) return session.current?.abort();
    unlockAudio();
    session.current = new AbortController();
    setRecording(true);
    setResult(null);
    try {
      const said = await listen(session.current.signal);
      setResult(said ? { kind: 'ok', text: `Verstanden: „${said}“` } : { kind: 'error', text: 'Nichts gehört' });
    } catch (e) {
      setResult({ kind: 'error', text: (e as Error).message });
    } finally {
      setRecording(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Spracherkennung</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>
        <form className="field" onSubmit={save}>
          <label className="label" htmlFor="stt-url">Basisadresse</label>
          <input id="stt-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://server:8000/v1" />
          <label className="label" htmlFor="stt-model">Modell</label>
          <input id="stt-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="whisper-1" />
          <label className="label" htmlFor="stt-key">API-Schlüssel (optional)</label>
          <input id="stt-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={hasKey ? 'gespeichert – leer lassen, um ihn zu behalten' : 'nur falls der Server einen verlangt'} />
          <div className="field-row">
            <button type="submit" className="btn">Speichern</button>
            {hasKey && <button type="button" className="btn" onClick={() => void api.openaiSttDeleteKey().then(() => setHasKey(false))}>Schlüssel entfernen</button>}
          </div>
        </form>
        <div className="field">
          <span className="label">Test</span>
          <div className="field-row">
            <button type="button" className="btn" disabled={!s.openaiSttUrl} onClick={() => void test()}>{recording ? '■ Fertig' : 'Mikrofon testen'}</button>
          </div>
          {result && <div className={`status ${result.kind}`}><span className={`dot ${result.kind === 'ok' ? 'ok' : 'err'}`} />{result.text}</div>}
        </div>
      </div>
    </div>
  );
}
