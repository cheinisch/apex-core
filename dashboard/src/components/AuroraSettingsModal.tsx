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
            Zwischen 1 und 9. Der passende Wert für deinen Standort steht unter „Für deinen Standort“.
          </div>
          {state.text && (
            <div className={`status ${state.kind}`}>
              <span className={`dot ${state.kind === 'ok' ? 'ok' : state.kind === 'error' ? 'err' : 'warn'}`} />
              {state.text}
            </div>
          )}
        </div>

        {info && (
          <>
            <div className="field">
              <div className="label">Für deinen Standort{s.homeName ? ` (${s.homeName})` : ''}</div>
              {info.visibility ? (
                <>
                  <ul className="info-list">
                    <li>
                      <span>Geomagnetische Breite</span>
                      <span className="val">{info.visibility.geomagneticLatitude.toFixed(1)}° N</span>
                    </li>
                    <li>
                      <span>Am Nordhorizont sichtbar ab</span>
                      <span className="val">{info.visibility.kpHorizon !== null ? `Kp ${info.visibility.kpHorizon}` : 'auch bei Kp 9 kaum'}</span>
                    </li>
                    <li>
                      <span>Über dir sichtbar ab</span>
                      <span className="val">{info.visibility.kpOverhead !== null ? `Kp ${info.visibility.kpOverhead}` : 'auch bei Kp 9 nicht'}</span>
                    </li>
                  </ul>
                  {info.visibility.kpHorizon !== null && info.visibility.kpHorizon !== s.auroraMinKp && (
                    <div className="field-row">
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void saveSettings({ auroraMinKp: info.visibility!.kpHorizon! }).then(check)}
                      >
                        Kp {info.visibility.kpHorizon} als Schwelle übernehmen
                      </button>
                    </div>
                  )}
                  <div className="hint">
                    Faustregel aus der Lage des Nordlichtovals (geomagnetische Breite) mit etwa 5° Spielraum für den Blick zum Horizont, keine Garantie. Dunkelheit, klarer Himmel und freie Sicht nach Norden braucht es zusätzlich.
                  </div>
                </>
              ) : (
                <div className="hint">Setze oben unter „Standort“ deinen Heimatstandort, dann berechnet Apex den Kp-Wert für deinen Ort.</div>
              )}
            </div>

            <div className="field">
              <div className="label">Aktuelle Lage</div>
              <ul className="info-list">
                <li><span>Kp jetzt</span><span className="val">{info.kpNow.kp !== null ? info.kpNow.kp.toFixed(1) : '–'}</span></li>
                {info.peak && (
                  <li><span>Höchster Kp der Vorhersage</span><span className="val">{info.peak.kp.toFixed(1)} · {time(info.peak.time)}</span></li>
                )}
                {info.solarWind && (
                  <li>
                    <span>Sonnenwind</span>
                    <span className="val">
                      Bz {info.solarWind.bz !== null ? `${info.solarWind.bz.toFixed(1)} nT` : '–'} · {info.solarWind.speed !== null ? `${Math.round(info.solarWind.speed)} km/s` : '–'}
                    </span>
                  </li>
                )}
                {info.ovation && (
                  <li>
                    <span>Ovation-Modell<span className="sub"> · Wahrscheinlichkeit, Stand {time(info.ovation.observationTime)}</span></span>
                    <span className="val">
                      {info.ovation.probability !== null ? `${Math.round(info.ovation.probability)} % hier` : '–'}
                      {info.ovation.northMax !== null && ` · bis ${Math.round(info.ovation.northMax)} % bei ${info.ovation.northLatitude}° N`}
                    </span>
                  </li>
                )}
              </ul>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
