import type { WeatherCardData } from '../lib/types';

/** Wetterkarte im Chat. Der Core hängt die Daten als Codeblock `weather` (JSON) an die Antwort. */

const WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const CLOCK = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

const ICONS: Record<string, string> = {
  Klar: '☀️',
  'Leicht bewölkt': '⛅',
  Bewölkt: '☁️',
  Nebel: '🌫️',
  Windig: '💨',
  Regen: '🌧️',
  Schneeregen: '🌨️',
  Schnee: '❄️',
  Hagel: '🌨️',
  Gewitter: '⛈️',
};

const icon = (summary: string) => ICONS[summary] ?? '·';
const rounded = (n: number) => Math.round(n);

/** Liest den JSON-Inhalt des Codeblocks; `null`, wenn er nicht zur Wetterkarte passt. */
export function parseWeatherCard(text: string): WeatherCardData | null {
  try {
    const data = JSON.parse(text) as Partial<WeatherCardData>;
    if (typeof data.place !== 'string' || !data.current || !Array.isArray(data.hours) || !Array.isArray(data.days)) {
      return null;
    }
    return data as WeatherCardData;
  } catch {
    return null;
  }
}

export function WeatherCard({ data }: { data: WeatherCardData }) {
  const { current, hours, days } = data;
  const today = days[0];
  return (
    <div className="weather-card">
      <div className="weather-place">{data.place}</div>

      <div className="weather-main">
        <span className="weather-icon" aria-hidden="true">{icon(current.summary)}</span>
        <span className="weather-temp">{rounded(current.tempC)}°</span>
        <div className="weather-meta">
          <div>{current.summary}</div>
          {today && <div className="weather-sub">{rounded(today.maxC)}° / {rounded(today.minC)}°</div>}
        </div>
      </div>

      <div className="weather-rows">
        {current.windKmh != null && (
          <div className="weather-row"><span>Wind</span><span>{rounded(current.windKmh)} km/h</span></div>
        )}
        {current.humidity != null && (
          <div className="weather-row"><span>Luftfeuchtigkeit</span><span>{rounded(current.humidity)} %</span></div>
        )}
      </div>

      {hours.length > 0 && (
        <div className="weather-hours">
          {hours.map((h) => (
            <div key={h.time} className="weather-hour">
              <span className="weather-hour-time">{CLOCK.format(new Date(h.time))}</span>
              <span aria-hidden="true">{icon(h.summary)}</span>
              <span>{rounded(h.tempC)}°</span>
            </div>
          ))}
        </div>
      )}

      {days.length > 0 && (
        <div className="weather-days">
          {days.map((d, i) => (
            <div key={d.date} className="weather-day">
              <span className="weather-day-name">{i === 0 ? 'Heute' : WEEKDAY.format(new Date(`${d.date}T12:00:00`))}</span>
              <span aria-hidden="true">{icon(d.summary)}</span>
              <span className="weather-day-temps">
                {rounded(d.minC)}° / {rounded(d.maxC)}°
              </span>
              {d.precipMm > 0 && <span className="weather-day-rain">{d.precipMm.toFixed(1)} mm</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
