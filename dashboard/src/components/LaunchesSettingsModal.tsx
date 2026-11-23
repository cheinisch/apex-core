import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';
import type { Launches } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : 'Termin offen';

/** Raketenstarts (Launch Library 2): ein-/ausschalten, Anzahl wählen und die anstehenden Starts als Liste ansehen. */
export function LaunchesSettingsModal({ open, onClose, s }: Props) {
  const [data, setData] = useState<Launches | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !s.launchesEnabled) return;
    setData(null);
    setError('');
    api.launches().then(setData).catch((e: Error) => setError(e.message));
  }, [open, s.launchesEnabled, s.launchesLimit]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Raketenstarts</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <label className="status small" htmlFor="launches-enabled">
            <input
              id="launches-enabled"
              type="checkbox"
              checked={s.launchesEnabled}
              onChange={(e) => void saveSettings({ launchesEnabled: e.target.checked })}
            />{' '}
            Anstehende Raketenstarts abfragen
          </label>
          <div className="hint">
            Quelle: Launch Library 2 von The Space Devs, ohne Zugangsdaten. Die freie Stufe erlaubt nur etwa 15 Abfragen pro Stunde, der Apex-Core merkt sich deshalb jede Antwort 20 Minuten. Zeiten sind der früheste Starttermin in deiner Ortszeit.
          </div>
        </div>

        {s.launchesEnabled && (
          <div className="field">
            <label className="label" htmlFor="launches-limit">Anzahl</label>
            <select id="launches-limit" value={s.launchesLimit} onChange={(e) => void saveSettings({ launchesLimit: Number(e.target.value) })}>
              {[3, 5, 10].map((n) => (
                <option key={n} value={n}>{n} Starts</option>
              ))}
            </select>
          </div>
        )}

        {s.launchesEnabled && !data && (
          <div className={`status ${error ? 'error' : 'loading'}`}>
            <span className={`dot ${error ? 'err' : 'warn'}`} />
            {error || 'Lädt …'}
          </div>
        )}

        {data && (
          <div className="field">
            <div className="label">Nächste Starts{data.stale ? ' (letzter Stand, Quelle antwortet gerade nicht)' : ''}</div>
            {data.launches.length ? (
              <ul className="info-list">
                {data.launches.map((l, i) => (
                  <li key={`${l.name}-${i}`}>
                    <span>
                      {l.name ?? 'Unbekannter Start'}
                      <span className="sub">
                        {' · '}
                        {[l.provider, l.rocket, l.location].filter(Boolean).join(' · ') || 'keine Angaben'}
                      </span>
                    </span>
                    <span className="val">
                      {when(l.net)}
                      {l.status && <span className="sub"> · {l.status}</span>}
                      {l.webcastLive && <span className="sub"> · Webcast live</span>}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="hint">Keine anstehenden Starts gefunden.</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
