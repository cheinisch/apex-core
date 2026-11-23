import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';
import type { Astronomy } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
}

const clock = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '–';
const day = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
const dayTime = (iso: string) => `${day(iso)}, ${clock(iso)}`;

/** Astronomie für den Heimatstandort (offline berechnet): ein-/ausschalten und die aktuelle Lage ansehen. */
export function AstronomySettingsModal({ open, onClose, s }: Props) {
  const [sky, setSky] = useState<Astronomy | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !s.astronomyEnabled) return;
    setSky(null);
    setError('');
    api.astronomy().then(setSky).catch((e: Error) => setError(e.message));
  }, [open, s.astronomyEnabled, s.homeLat, s.homeLon]);

  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Astronomie</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <label className="status small" htmlFor="astronomy-enabled">
            <input
              id="astronomy-enabled"
              type="checkbox"
              checked={s.astronomyEnabled}
              onChange={(e) => void saveSettings({ astronomyEnabled: e.target.checked })}
            />{' '}
            Mond, Sterne und Meteore berechnen
          </label>
          <div className="hint">
            Wird für den Heimatstandort offline berechnet, es ist keine externe Quelle nötig. Die Meteorstrom-Maxima sind Näherungswerte (± 1 Tag), die Zenitrate (ZHR) gilt für ideale Bedingungen.
          </div>
        </div>

        {s.astronomyEnabled && !sky && (
          <div className={`status ${error ? 'error' : 'loading'}`}>
            <span className={`dot ${error ? 'err' : 'warn'}`} />
            {error || 'Berechnet …'}
          </div>
        )}

        {sky && (
          <>
            <div className="field">
              <div className="label">Mond</div>
              <ul className="info-list">
                <li><span>Phase</span><span className="val">{sky.moon.phase} · {Math.round(sky.moon.illumination)} % beleuchtet</span></li>
                <li><span>Auf- und Untergang</span><span className="val">{clock(sky.moon.rise)} / {clock(sky.moon.set)}</span></li>
                <li><span>Nächster Vollmond</span><span className="val">{dayTime(sky.moon.nextFull)}</span></li>
                <li><span>Nächster Neumond</span><span className="val">{dayTime(sky.moon.nextNew)}</span></li>
              </ul>
            </div>

            <div className="field">
              <div className="label">Sonne und Dunkelheit (nächste 24 Stunden)</div>
              <ul className="info-list">
                <li><span>Sonnenauf- und -untergang</span><span className="val">{clock(sky.sun.rise)} / {clock(sky.sun.set)}</span></li>
                <li>
                  <span>Astronomisch dunkel</span>
                  <span className="val">{sky.sun.darkStart && sky.sun.darkEnd ? `${clock(sky.sun.darkStart)} bis ${clock(sky.sun.darkEnd)}` : 'nicht dunkel genug'}</span>
                </li>
                <li><span>Dunkelstunden, davon ohne Mond</span><span className="val">{sky.sun.darkHours} h, davon {sky.sun.moonFreeDarkHours} h</span></li>
              </ul>
            </div>

            <div className="field">
              <div className="label">Planeten und Milchstraße</div>
              <ul className="info-list">
                {sky.planets.map((p) => (
                  <li key={p.name}>
                    <span>{p.name}{p.magnitude !== null && <span className="sub"> · {p.magnitude} mag</span>}</span>
                    <span className="val">{p.visible && p.maxAltitude !== null ? `bis ${p.maxAltitude}° um ${clock(p.bestTime)}` : 'nicht sichtbar'}</span>
                  </li>
                ))}
                <li>
                  <span>Milchstraße (Zentrum)</span>
                  <span className="val">{sky.milkyWay.visible && sky.milkyWay.maxAltitude !== null ? `bis ${sky.milkyWay.maxAltitude}° um ${clock(sky.milkyWay.bestTime)}` : 'nicht sichtbar'}</span>
                </li>
              </ul>
            </div>

            <div className="field">
              <div className="label">Meteorströme (nächste 60 Tage)</div>
              {sky.meteors.length ? (
                <ul className="info-list">
                  {sky.meteors.map((m) => (
                    <li key={m.name}>
                      <span>
                        {m.name}
                        <span className="sub"> · Maximum {day(m.peak)}, in {m.daysUntil} {m.daysUntil === 1 ? 'Tag' : 'Tagen'}{m.note ? ` · ${m.note}` : ''}</span>
                      </span>
                      <span className="val">ZHR {m.zhr} · Mond {m.moonIllumination} % · {m.conditions}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="hint">In den nächsten 60 Tagen steht kein größerer Meteorstrom an.</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
