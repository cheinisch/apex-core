import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { assistantName, saveSettings, type Settings } from '../lib/settings';
import type { TtsRun, TtsStats, TtsStatus } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
  /** Nach Verbinden oder Stimmwechsel, damit die Zeile in den Einstellungen den Stand neu prüft. */
  onChanged: () => void;
}

type LastRun = Pick<TtsRun, 'genMs' | 'audioMs' | 'rtf' | 'coldStart' | 'chars'>;

/** Sprachen von Voicebox (Kürzel → Name), in der Reihenfolge der Auswahl. */
export const TTS_LANGUAGES: [string, string][] = [
  ['de', 'Deutsch'], ['en', 'Englisch'], ['fr', 'Französisch'], ['es', 'Spanisch'], ['it', 'Italienisch'],
  ['nl', 'Niederländisch'], ['pt', 'Portugiesisch'], ['pl', 'Polnisch'], ['ru', 'Russisch'], ['tr', 'Türkisch'],
  ['da', 'Dänisch'], ['sv', 'Schwedisch'], ['no', 'Norwegisch'], ['fi', 'Finnisch'], ['el', 'Griechisch'],
  ['he', 'Hebräisch'], ['ar', 'Arabisch'], ['hi', 'Hindi'], ['ms', 'Malaiisch'], ['sw', 'Suaheli'],
  ['zh', 'Chinesisch'], ['ja', 'Japanisch'], ['ko', 'Koreanisch'],
];

/** Vorgabe-Testsatz; „Zurücksetzen“ stellt ihn wieder her. Bearbeitungen werden nicht gespeichert. */
export const defaultTestSentence = (s: Settings) =>
  `Hallo, hier spricht ${assistantName(s)}. Die Sprachausgabe funktioniert einwandfrei.`;

const sec = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s`);
const num = (v: number | null, digits = 2) => (v === null ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: digits }));

function rtfText(rtf: number | null): string {
  if (rtf === null) return '–';
  return `${num(rtf)} × ${rtf < 1 ? '(schneller als Echtzeit)' : '(langsamer als Echtzeit)'}`;
}

/** Voicebox (Sprachausgabe): Adresse, Stimme, editierbarer Testsatz mit Abspielen und Performance-Anzeige. */
export function VoiceboxSettingsModal({ open, onClose, s, onChanged }: Props) {
  const [host, setHost] = useState(s.voiceboxHost);
  const [port, setPort] = useState(s.voiceboxPort);
  const [error, setError] = useState('');
  const [conn, setConn] = useState<{ kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  const [info, setInfo] = useState<TtsStatus | null>(null);
  const [text, setText] = useState(() => defaultTestSentence(s));
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState('');
  const [last, setLast] = useState<LastRun | null>(null);
  const [stats, setStats] = useState<TtsStats | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopAudio = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      URL.revokeObjectURL(a.src);
      audioRef.current = null;
    }
    setPlaying(false);
  }, []);

  const check = useCallback(async () => {
    setConn({ kind: 'loading', text: 'Prüft …' });
    try {
      const v = await api.ttsStatus('voicebox');
      setInfo(v);
      const parts = [
        `Verbunden${v.gpu ? ` · ${v.gpu}` : ''}`,
        v.modelLoaded ? 'Modell geladen' : 'Modell noch nicht geladen',
        `${v.profiles.length} Stimmen`,
      ];
      setConn({ kind: v.healthy ? 'ok' : 'error', text: parts.join(' · ') });
    } catch (e) {
      setInfo(null);
      setConn({ kind: 'error', text: (e as Error).message });
    }
    void api.ttsStats().then(setStats, () => setStats(null));
  }, []);

  // Beim Öffnen Felder nachziehen und den Stand prüfen; beim Schließen die Wiedergabe beenden.
  useEffect(() => {
    if (!open) {
      stopAudio();
      return;
    }
    setHost(s.voiceboxHost);
    setPort(s.voiceboxPort);
    setError('');
    setPlayError('');
    if (s.voiceboxHost) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => stopAudio, [stopAudio]);

  if (!open) return null;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    const h = host.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const p = port.trim();
    if (!h) {
      setError('Bitte eine Adresse eintragen.');
      return;
    }
    if (p && (!/^\d{1,5}$/.test(p) || Number(p) < 1 || Number(p) > 65535)) {
      setError('Der Port muss eine Zahl zwischen 1 und 65535 sein.');
      return;
    }
    setError('');
    setHost(h);
    await saveSettings({ voiceboxHost: h, voiceboxPort: p });
    await check();
    onChanged();
  }

  async function selectVoice(id: string) {
    await saveSettings({ voiceboxVoice: id });
    onChanged();
  }

  async function selectLanguage(code: string) {
    await saveSettings({ voiceboxLanguage: code });
  }

  async function play() {
    stopAudio();
    setPlayError('');
    setBusy(true);
    try {
      const { audio, run } = await api.ttsSpeak('voicebox', text.trim(), voice || undefined, language);
      setLast(run);
      const url = URL.createObjectURL(audio);
      const a = new Audio(url);
      audioRef.current = a;
      a.onended = stopAudio;
      a.onerror = () => {
        setPlayError('Das Audio ließ sich nicht abspielen.');
        stopAudio();
      };
      setPlaying(true);
      await a.play();
    } catch (e) {
      setPlayError((e as Error).message);
      stopAudio();
    } finally {
      setBusy(false);
      void api.ttsStats().then(setStats, () => undefined);
      void check();
    }
  }

  const profiles = info?.profiles ?? [];
  // Ohne gespeicherte Stimme nutzt der Core nichts; wir zeigen die erste an und speichern sie beim Abspielen mit.
  const voice = s.voiceboxVoice || profiles[0]?.id || '';
  const language = s.voiceboxLanguage || 'de';
  const fallback = defaultTestSentence(s);
  const dotKind = conn.kind === 'ok' ? 'ok' : conn.kind === 'error' ? 'err' : 'warn';

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Voicebox-Einstellungen</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="vb-host">IP-Adresse und Port</label>
          <div className="field-row">
            <input id="vb-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="172.16.2.37" />
            <input id="vb-port" value={port} onChange={(e) => setPort(e.target.value)} placeholder="17493" inputMode="numeric" style={{ flex: '0 0 110px' }} />
            <button type="submit" className="btn">{conn.kind === 'loading' ? 'Prüft …' : 'Verbinden'}</button>
          </div>
          <div className="hint">Die Adresse nutzt der Apex-Core, nicht der Browser.</div>
          {error && <div className="status error"><span className="dot err" />{error}</div>}
          {conn.text && <div className={`status ${conn.kind}`}><span className={`dot ${dotKind}`} />{conn.text}</div>}
        </form>

        {profiles.length > 0 && (
          <div className="field">
            <label className="label" htmlFor="vb-voice">Stimme</label>
            <select id="vb-voice" value={voice} onChange={(e) => void selectVoice(e.target.value)}>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.language ? ` (${p.language})` : ''}</option>
              ))}
            </select>
          </div>
        )}

        <div className="field">
          <label className="label" htmlFor="vb-lang">Sprache</label>
          <select id="vb-lang" value={language} onChange={(e) => void selectLanguage(e.target.value)}>
            {TTS_LANGUAGES.map(([code, name]) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
          <div className="hint">Muss zum Text passen, sonst klingt die Aussprache falsch.</div>
        </div>

        <div className="field">
          <label className="label" htmlFor="vb-text">Testsatz</label>
          <textarea id="vb-text" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="field-row">
            <button type="button" className="btn" disabled={!voice || !text.trim() || busy} onClick={() => void play()}>
              {busy ? 'Erzeugt …' : '▶ Abspielen'}
            </button>
            {playing && <button type="button" className="btn" onClick={stopAudio}>■ Stopp</button>}
            <button type="button" className="btn" disabled={text === fallback} onClick={() => setText(fallback)}>Zurücksetzen</button>
          </div>
          {!s.voiceboxHost && <div className="hint">Zuerst oben die Adresse eintragen und verbinden.</div>}
          {busy && !last && <div className="hint">Die erste Anfrage dauert länger, wenn das Modell erst geladen werden muss.</div>}
          {playError && <div className="status error"><span className="dot err" />{playError}</div>}
        </div>

        {(last || (stats && stats.runs.length > 0) || info) && (
          <div className="field">
            <div className="label">Performance</div>
            <div className="tts-perf">
              {info && (
                <>
                  <span className="muted">Modell</span>
                  <span>{info.modelLoaded ? 'geladen' : 'nicht geladen'}</span>
                  <span className="muted">GPU</span>
                  <span>{info.gpu ?? 'keine'}{info.vramMb !== null ? ` · ${num(info.vramMb / 1024, 1)} GB belegt` : ''}</span>
                </>
              )}
              {last && (
                <>
                  <span className="muted">Letzter Lauf</span>
                  <span>
                    {sec(last.genMs)} für {sec(last.audioMs)} Audio · {last.chars} Zeichen{last.coldStart ? ' · Kaltstart (Modell wurde geladen)' : ''}
                  </span>
                  <span className="muted">Echtzeitfaktor</span>
                  <span>{rtfText(last.rtf)}</span>
                </>
              )}
              {stats && stats.average.count > 0 && (
                <>
                  <span className="muted">Mittel ({stats.average.count} Läufe)</span>
                  <span>
                    {sec(stats.average.genMs)} · {rtfText(stats.average.rtf)} · {num(stats.average.charsPerSecond, 1)} Zeichen/s
                  </span>
                </>
              )}
            </div>
            <div className="hint">Mittelwerte zählen ohne Kaltstart und gelten seit dem letzten Neustart des Cores (höchstens 20 Läufe).</div>
          </div>
        )}
      </div>
    </div>
  );
}
