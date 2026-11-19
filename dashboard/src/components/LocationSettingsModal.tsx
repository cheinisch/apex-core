import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, useSettings } from '../lib/settings';

type Status = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

/** Heimatstandort für die Wetteranzeige in der Übersicht (DWD/Bright Sky), nur lokal im Browser gespeichert.
 * Die Adresse wird per Geocoding (Nominatim/OpenStreetMap, über apex-tools) in Koordinaten übersetzt. */
export function LocationSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSettings();
  const [address, setAddress] = useState(s.homeName);
  const [name, setName] = useState(s.homeName);
  const [lat, setLat] = useState<number | null>(s.homeLat);
  const [lon, setLon] = useState<number | null>(s.homeLon);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  // Beim Öffnen auf den zuletzt gespeicherten Stand zurücksetzen.
  useEffect(() => {
    if (!open) return;
    setAddress(s.homeName);
    setName(s.homeName);
    setLat(s.homeLat);
    setLon(s.homeLon);
    setStatus({ kind: 'idle' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function searchAddress(e: React.FormEvent) {
    e.preventDefault();
    if (!address.trim()) return;
    setStatus({ kind: 'loading', text: 'Suche Adresse …' });
    try {
      const r = await api.geocode(address.trim());
      setLat(r.lat);
      setLon(r.lon);
      if (!name.trim()) setName(r.displayName.split(',')[0]);
      setStatus({ kind: 'ok', text: r.displayName });
    } catch (e) {
      setLat(null);
      setLon(null);
      setStatus({ kind: 'error', text: (e as Error).message });
    }
  }

  function useBrowserLocation() {
    if (!navigator.geolocation) {
      setStatus({ kind: 'error', text: 'Geolocation wird von diesem Browser nicht unterstützt.' });
      return;
    }
    setStatus({ kind: 'loading', text: 'Standort wird ermittelt …' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude);
        setLon(pos.coords.longitude);
        setStatus({ kind: 'ok', text: `${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}` });
      },
      (err) => setStatus({ kind: 'error', text: err.message }),
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  function save() {
    if (!name.trim() || lat == null || lon == null) return;
    saveSettings({ homeName: name.trim(), homeLat: lat, homeLon: lon });
    onClose();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Standort</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={searchAddress}>
          <label className="label" htmlFor="home-address">Adresse</label>
          <div className="field-row">
            <input
              id="home-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="z. B. Hauptstraße 1, Geisenheim"
            />
            <button type="submit" className="btn" disabled={!address.trim() || status.kind === 'loading'}>Suchen</button>
          </div>
          <div className="field-row">
            <button type="button" className="btn grow" onClick={useBrowserLocation}>
              📍 {status.kind === 'loading' ? 'Ermittle …' : 'Standort des Browsers verwenden'}
            </button>
          </div>

          {status.kind === 'ok' && <div className="status small ok"><span className="dot ok" />Gefunden: {status.text}</div>}
          {status.kind === 'error' && <div className="status small error"><span className="dot err" />{status.text}</div>}

          <label className="label" htmlFor="home-name" style={{ marginTop: 16, display: 'block' }}>Anzeigename</label>
          <div className="field-row">
            <input id="home-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Geisenheim" />
          </div>

          <div className="hint">Wird für das Wetter in der Übersicht genutzt (DWD, über Bright Sky) und nur hier lokal im Browser gespeichert.</div>
          <button type="button" className="btn" style={{ marginTop: 16 }} disabled={!name.trim() || lat == null || lon == null} onClick={save}>
            Speichern
          </button>
        </form>
      </div>
    </div>
  );
}
