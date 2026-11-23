import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';
import type { Aurora } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
}

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '–';

/** Nordlicht-Quelle (NOAA SWPC): ein-/ausschalten, Kp-Schwelle setzen und die aktuelle Lage prüfen. */
export function AuroraSettingsModal({ open, onClose, s }: Props) {
  const [minKp, setMinKp] = useState(String(s.auroraMinKp));
  const [info, setInfo] = useState<Aurora | null>(null);
  const [state, setState] = useState<{ kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  useEffect(() => { if (open) setMinKp(String(s.auroraMinKp)); }, [open, s.auroraMinKp]);

  async function check() {
    setState({ kind: 'loading', text: 'Prüft …' });
    try {
      const a = await api.aurora();
      setInfo(a);
      setState({ kind: 'ok', text: a.alert ? `Nordlicht möglich: ${a.reasons.join(' · ')}` : 'Verbunden, keine Nordlicht-Lage erreicht' });
    } catch (e) {
      setInfo(null);
      setState({ kind: 'error', text: (e as Error).message });
    }
  }

  // Beim Öffnen einmal prüfen (nur wenn die Quelle an ist), die Schwelle ist dann schon gespeichert.
  useEffect(() => {
    if (open && s.auroraEnabled) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const commitMinKp = () => {
    const v = Number(minKp.replace(',', '.'));
    if (!Number.isFinite(v) || v < 1 || v > 9) {
      setMinKp(String(s.auroraMinKp));
      return;
    }
    if (v !== s.auroraMinKp) void saveSettings({ auroraMinKp: v }).then(check);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Nordlicht (NOAA SWPC)</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <label className="status small" htmlFor="aurora-enabled">
            <input
              id="aurora-enabled"
              type="checkbox"
              checked={s.auroraEnabled}
              onChange={(e) => void saveSettings({ auroraEnabled: e.target.checked })}
            />{' '}
            Nordlicht-Lage abfragen
          </label>
          <div className="hint">
            Quelle: NOAA Space Weather Prediction Center, ohne Zugangsdaten. Der Apex-Core fragt sie über den Tools-Dienst ab, nicht der Browser.
          </div>
        </div>

        <div className="field">
          <label className="label" htmlFor="aurora-kp">Kp-Schwelle</label>
          <div className="field-row">
            <input
              id="aurora-kp"
              value={minKp}
              inputMode="decimal"
              onChange={(e) => setMinKp(e.target.value)}
              onBlur={commitMinKp}
              style={{ flex: 'none', width: 110 }}
            />
            <button type="button" className="btn" disabled={!s.auroraEnabled} onClick={() => void check()}>
              {state.kind === 'loading' ? 'Prüft …' : 'Jetzt prüfen'}
            </button>
          </div>
          <div className="hint">
            Zwischen 1 und 9. In Mitteleuropa (etwa 50° N) ist Nordlicht erst bei starken Sonnenstürmen ab etwa Kp 7 am Nordhorizont sichtbar.
          </div>
          {state.text && (
            <div className={`status ${state.kind}`}>
              <span className={`dot ${state.kind === 'ok' ? 'ok' : state.kind === 'error' ? 'err' : 'warn'}`} />
              {state.text}
            </div>
          )}
        </div>

        {info && (
          <div className="field">
            <div className="label">Aktuelle Lage</div>
            <div className="hint">
              Kp jetzt: {info.kpNow.kp !== null ? info.kpNow.kp.toFixed(1) : '–'}
              {info.peak && <> · Höchstwert der Vorhersage: {info.peak.kp.toFixed(1)} ({time(info.peak.time)})</>}
              {info.solarWind && (
                <> · Sonnenwind: Bz {info.solarWind.bz !== null ? `${info.solarWind.bz.toFixed(1)} nT` : '–'}, {info.solarWind.speed !== null ? `${Math.round(info.solarWind.speed)} km/s` : '–'}</>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
