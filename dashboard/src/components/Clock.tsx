import { useEffect, useState } from 'react';
import type { Weather } from '../lib/types';

export function Clock({ weather }: { weather: Weather | null }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10000);
    return () => clearInterval(id);
  }, []);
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
    </div>
  );
}

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 11 ? 'Guten Morgen.' : h < 18 ? 'Guten Tag.' : 'Guten Abend.';
}
