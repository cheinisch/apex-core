import { useEffect, useState } from 'react';
import type { Warnings, Weather } from '../lib/types';

const isSevere = (severity: string | null) => /severe|extreme/i.test(severity ?? '');

export function Clock({ weather, warnings }: { weather: Weather | null; warnings?: Warnings | null }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(id);
  }, []);

  const items = [
    ...(warnings?.dwd ?? []).map((a) => ({ severity: a.severity, headline: a.headline })),
    ...(warnings?.bund ?? []).map((b) => ({ severity: b.severity, headline: b.headline })),
  ];

  return (
    <div>
      <div className="label">Apex · Agentic OS</div>
      <div className="clock">{now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div>
      <div className="meta">
        <span className="label">{now.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: 'short' })}</span>
        {weather && (
          <>
            <span className="temp">{Math.round(weather.tempC)} °C</span>
            <span className="label">{weather.summary}</span>
          </>
        )}
      </div>
      {items.length > 0 && (
        <div className="warnings">
          {items.slice(0, 3).map((it, i) => (
            <div key={i} className="warning">
              <span className={`dot ${isSevere(it.severity) ? 'err' : 'warn'}`} />
              {it.headline}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function greeting(d = new Date()) {
  const h = d.getHours();
  if (h < 5) return 'Gute Nacht.';
  if (h < 11) return 'Guten Morgen.';
  if (h < 14) return 'Guten Tag.';
  if (h < 18) return 'Schönen Nachmittag.';
  if (h < 22) return 'Guten Abend.';
  return 'Gute Nacht.';
}
