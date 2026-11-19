import { useEffect, useState } from 'react';
import { saveSettings, useSettings } from '../lib/settings';

type GeoStatus = { kind: 'idle' | 'loading' | 'error'; text?: string };

/** Heimatstandort für die Wetteranzeige in der Übersicht (DWD/Bright Sky), nur lokal im Browser gespeichert. */
export function LocationSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSettings();
  const [name, setName] = useState(s.homeName);
  const [lat, setLat] = useState(s.homeLat != null ? String(s.homeLat) : '');
  const [lon, setLon] = useState(s.homeLon != null ? String(s.homeLon) : '');
  const [geo, setGeo] = useState<GeoStatus>({ kind: 'idle' });

  // Beim Öffnen auf den zuletzt gespeicherten Stand zurücksetzen.
  useEffect(() => {
    if (!open) return;
    setName(s.homeName);
    setLat(s.homeLat != null ? String(s.homeLat) : '');
    setLon(s.homeLon != null ? String(s.homeLon) : '');
    setGeo({ kind: 'idle' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  function useBrowserLocation() {
    if (!navigator.geolocation) {
      setGeo({ kind: 'error', text: 'Geolocation wird von diesem Browser nicht unterstützt.' });
      return;
    }
    setGeo({ kind: 'loading', text: 'Standort wird ermittelt …' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLon(pos.coords.longitude.toFixed(5));
        setGeo({ kind: 'idle' });
      },
      (err) => setGeo({ kind: 'error', text: err.message }),
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const la = Number(lat.replace(',', '.'));
    const lo = Number(lon.replace(',', '.'));
    if (!name.trim() || Number.isNaN(la) || Number.isNaN(lo)) return;
    saveSettings({ homeName: name.trim(), homeLat: la, homeLon: lo });
    onClose();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Standort</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={save}>
          <label className="label" htmlFor="home-name">Name</label>
          <div className="field-row">
            <input id="home-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Geisenheim" />
          </div>

          <label className="label" style={{ marginTop: 16, display: 'block' }}>Koordinaten</label>
          <div className="field-row">
            <input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Breitengrad" inputMode="decimal" />
            <input value={lon} onChange={(e) => setLon(e.target.value)} placeholder="Längengrad" inputMode="decimal" />
          </div>
          <div className="field-row">
            <button type="button" className="btn grow" onClick={useBrowserLocation}>
              📍 {geo.kind === 'loading' ? 'Ermittle …' : 'Standort des Browsers verwenden'}
            </button>
          </div>
          {geo.kind === 'error' && <div className="status error"><span className="dot err" />{geo.text}</div>}

          <div className="hint">Wird für das Wetter in der Übersicht genutzt (DWD, über Bright Sky) und nur hier lokal im Browser gespeichert.</div>
          <button type="submit" className="btn" style={{ marginTop: 16 }} disabled={!name.trim() || !lat.trim() || !lon.trim()}>Speichern</button>
        </form>
      </div>
    </div>
  );
}
