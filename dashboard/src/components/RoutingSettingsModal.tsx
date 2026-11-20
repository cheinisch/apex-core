import { useEffect, useState } from 'react';
import { saveSettings, type Settings } from '../lib/settings';

interface Props {
  open: boolean;
  onClose: () => void;
  s: Settings;
}

/** Routen-Dienst (OSRM oder Valhalla) und Fortbewegungsart für den Routen-Agenten. */
export function RoutingSettingsModal({ open, onClose, s }: Props) {
  const [url, setUrl] = useState(s.routingUrl);
  useEffect(() => { if (open) setUrl(s.routingUrl); }, [open, s.routingUrl]);
  if (!open) return null;

  const commitUrl = () => {
    const v = url.trim();
    if (v !== s.routingUrl) void saveSettings({ routingUrl: v });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Routen-Dienst</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <label className="label" htmlFor="routing-provider">Anbieter</label>
          <select
            id="routing-provider"
            value={s.routingProvider}
            onChange={(e) => void saveSettings({ routingProvider: e.target.value as Settings['routingProvider'] })}
          >
            <option value="osrm">OSRM</option>
            <option value="valhalla">Valhalla</option>
          </select>
        </div>

        <div className="field">
          <label className="label" htmlFor="routing-url">Adresse</label>
          <div className="field-row">
            <input
              id="routing-url"
              type="url"
              value={url}
              placeholder={s.routingProvider === 'osrm' ? 'leer = öffentlicher Demo-Server' : 'z. B. http://valhalla:8002'}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={commitUrl}
            />
          </div>
        </div>

        <div className="field">
          <label className="label" htmlFor="routing-profile">Fortbewegungsart</label>
          <select
            id="routing-profile"
            value={s.routingProfile}
            onChange={(e) => void saveSettings({ routingProfile: e.target.value as Settings['routingProfile'] })}
          >
            <option value="driving">Auto</option>
            <option value="cycling">Fahrrad</option>
            <option value="walking">zu Fuß</option>
          </select>
          <div className="hint">Der öffentliche OSRM-Demo-Server rechnet nur Auto-Routen. Für Rad und Fußweg eine eigene Instanz angeben.</div>
        </div>
      </div>
    </div>
  );
}

/** Geocoder (Nominatim oder Photon) für die Adressauflösung des Routen-Agenten. */
export function GeocoderSettingsModal({ open, onClose, s }: Props) {
  const [url, setUrl] = useState(s.geocoderUrl);
  useEffect(() => { if (open) setUrl(s.geocoderUrl); }, [open, s.geocoderUrl]);
  if (!open) return null;

  const commitUrl = () => {
    const v = url.trim();
    if (v !== s.geocoderUrl) void saveSettings({ geocoderUrl: v });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Geocoder</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <label className="label" htmlFor="geocoder-provider">Anbieter</label>
          <select
            id="geocoder-provider"
            value={s.geocoderProvider}
            onChange={(e) => void saveSettings({ geocoderProvider: e.target.value as Settings['geocoderProvider'] })}
          >
            <option value="nominatim">Nominatim (OpenStreetMap)</option>
            <option value="photon">Photon</option>
          </select>
        </div>

        {s.geocoderProvider === 'photon' && (
          <div className="field">
            <label className="label" htmlFor="geocoder-url">Adresse</label>
            <div className="field-row">
              <input
                id="geocoder-url"
                type="url"
                value={url}
                placeholder="z. B. http://photon:2322"
                onChange={(e) => setUrl(e.target.value)}
                onBlur={commitUrl}
              />
            </div>
          </div>
        )}

        <div className="hint">Photon braucht eine eigene Instanz. Nominatim ist öffentlich und an Nutzungsbedingungen gebunden.</div>
      </div>
    </div>
  );
}
