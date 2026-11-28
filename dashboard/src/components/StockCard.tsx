import { useMemo, useState } from 'react';
import type { StockCardData, StockCardItem } from '../lib/types';

/** Aktienkarte im Chat. Der Core hängt die Daten als Codeblock `stock` (JSON) an die Antwort; eine Aktie = Kursverlauf, 2–3 = Vergleich. */

const W = 488;
const H = 150;
const TOP = 10;
const BOTTOM = 142;
const RANGES = [
  { id: '1W', label: '1W', days: 7 },
  { id: '1M', label: '1M', days: 31 },
  { id: '3M', label: '3M', days: 92 },
  { id: 'MAX', label: 'Max', days: Infinity },
] as const;
type RangeId = (typeof RANGES)[number]['id'];

// Vergleich: Farbe plus Strichart, damit die Linien auch ohne Farbe unterscheidbar sind.
const SERIES = [
  { color: '#4fd6ff', dash: undefined },
  { color: '#a46bff', dash: '5 3' },
  { color: '#ffb547', dash: '1 3' },
] as const;
const UP = '#3ef0a0';
const DOWN = '#ff5c7a';

const DAY = 86_400_000;
const time = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
const DATE = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const STAMP = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(n);
  } catch {
    return `${n.toFixed(2).replace('.', ',')} ${currency}`;
  }
}
const num = (n: number, digits = 2) => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pct = (n: number) => `${n < 0 ? '−' : '+'}${num(Math.abs(n), 1)} %`;

/** Liest den JSON-Inhalt des Codeblocks; `null`, wenn er nicht zur Aktienkarte passt. */
export function parseStockCard(text: string): StockCardData | null {
  try {
    const data = JSON.parse(text) as Partial<StockCardData>;
    if (!Array.isArray(data.items) || data.items.length === 0) return null;
    const ok = data.items.every(
      (i) => typeof i?.symbol === 'string' && typeof i.price === 'number' && Array.isArray(i.points) && i.points.length >= 2,
    );
    return ok ? (data as StockCardData) : null;
  } catch {
    return null;
  }
}

function inRange(item: StockCardItem, days: number): [string, number][] {
  if (!Number.isFinite(days)) return item.points;
  const cut = time(item.points[item.points.length - 1][0]) - days * DAY;
  const part = item.points.filter(([d]) => time(d) >= cut);
  return part.length >= 2 ? part : item.points.slice(-2);
}

function Tabs({ value, onChange }: { value: RangeId; onChange: (r: RangeId) => void }) {
  return (
    <div className="stock-tabs" role="group" aria-label="Zeitraum">
      {RANGES.map((r) => (
        <button key={r.id} type="button" className={value === r.id ? 'on' : ''} aria-pressed={value === r.id} onClick={() => onChange(r.id)}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

interface Line {
  item: StockCardItem;
  pts: [number, number][]; // [Zeit, Wert]
  color: string;
  dash?: string;
}

/** Zeichnet die Linien; `values` sind Kurse (eine Aktie) oder Prozent (Vergleich). */
function Chart({ lines, area, unit, label }: { lines: Line[]; area: boolean; unit: (v: number) => string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const all = lines.flatMap((l) => l.pts);
  const t0 = Math.min(...all.map((p) => p[0]));
  const t1 = Math.max(...all.map((p) => p[0]));
  let lo = Math.min(...all.map((p) => p[1]));
  let hi = Math.max(...all.map((p) => p[1]));
  if (!area) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  const pad = (hi - lo || 1) * 0.08;
  lo -= pad;
  hi += pad;
  const plotW = area ? W - 58 : W - 88;
  const x = (t: number) => (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * plotW);
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (BOTTOM - TOP);
  const grid = [0.2, 0.5, 0.8].map((f) => hi - (hi - lo) * f);
  const path = (pts: [number, number][]) => 'M' + pts.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' L');

  const main = lines[0];
  const hoverT = hover != null ? main.pts[hover][0] : null;
  const nearest = (l: Line) => (hoverT == null ? null : l.pts.reduce((a, b) => (Math.abs(b[0] - hoverT) < Math.abs(a[0] - hoverT) ? b : a)));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const t = t0 + (Math.min(Math.max(px, 0), plotW) / plotW) * (t1 - t0);
    let best = 0;
    main.pts.forEach((p, i) => {
      if (Math.abs(p[0] - t) < Math.abs(main.pts[best][0] - t)) best = i;
    });
    setHover(best);
  };

  return (
    <svg
      className="stock-chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      onPointerMove={onMove}
      onPointerLeave={() => setHover(null)}
    >
      {grid.map((v) => (
        <g key={v}>
          <line x1="0" x2={plotW} y1={y(v)} y2={y(v)} className="stock-grid" />
          <text x={W} y={y(v) + 3.5} textAnchor="end" className="stock-axis">{unit(v)}</text>
        </g>
      ))}
      {!area && <line x1="0" x2={plotW} y1={y(0)} y2={y(0)} className="stock-grid zero" />}
      {area && (
        <>
          <defs>
            <linearGradient id="stock-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={main.color} stopOpacity="0.28" />
              <stop offset="1" stopColor={main.color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${path(main.pts)} L${x(t1).toFixed(1)},${BOTTOM} L${x(t0).toFixed(1)},${BOTTOM} Z`} fill="url(#stock-fill)" />
        </>
      )}
      {[...lines].reverse().map((l) => (
        <path key={l.item.symbol} d={path(l.pts)} fill="none" stroke={l.color} strokeWidth="1.8" strokeDasharray={l.dash} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {lines.map((l) => {
        const last = l.pts[l.pts.length - 1];
        return (
          <g key={l.item.symbol}>
            <circle cx={x(last[0])} cy={y(last[1])} r="3" fill={l.color} />
            {!area && (
              <text x={plotW + 8} y={y(last[1]) + 3.5} className="stock-end" fill={l.color}>
                {l.item.symbol} {unit(last[1])}
              </text>
            )}
          </g>
        );
      })}
      {hoverT != null && (
        <g pointerEvents="none">
          <line x1={x(hoverT)} x2={x(hoverT)} y1={TOP - 2} y2={BOTTOM} className="stock-cursor" />
          {lines.map((l) => {
            const p = nearest(l);
            return p ? <circle key={l.item.symbol} cx={x(p[0])} cy={y(p[1])} r="3.5" fill="#03070c" stroke={l.color} strokeWidth="1.5" /> : null;
          })}
          <text x={Math.min(Math.max(x(hoverT), 90), plotW)} y="8" textAnchor="end" dx={-6} className="stock-tip">
            {DATE.format(hoverT)} · {lines.map((l) => unit(nearest(l)![1])).join(' · ')}
          </text>
        </g>
      )}
    </svg>
  );
}

function Axis({ pts }: { pts: [number, number][] }) {
  const t0 = pts[0][0];
  const t1 = pts[pts.length - 1][0];
  return (
    <div className="stock-dates">
      {[0, 1 / 3, 2 / 3, 1].map((f) => (
        <span key={f}>{DATE.format(t0 + (t1 - t0) * f)}</span>
      ))}
    </div>
  );
}

function stamp(item: StockCardItem): string {
  const parts: string[] = [];
  if (item.source) parts.push(`Quelle: ${item.source}`);
  if (item.asOf) {
    const d = new Date(item.asOf);
    if (!Number.isNaN(d.getTime())) parts.push(`Stand ${STAMP.format(d)}`);
  }
  parts.push('Schlusskurse');
  return parts.join(' · ');
}

export function StockCard({ data }: { data: StockCardData }) {
  const { items } = data;
  const compare = items.length > 1;
  const longest = Math.max(...items.map((i) => time(i.points[i.points.length - 1][0]) - time(i.points[0][0])));
  const [range, setRange] = useState<RangeId>(longest > 40 * DAY ? '1M' : 'MAX');
  const days = RANGES.find((r) => r.id === range)!.days;

  const lines: Line[] = useMemo(
    () =>
      items.map((item, i) => {
        const part = inRange(item, days);
        const base = part[0][1];
        const pts = part.map(([d, c]): [number, number] => [time(d), compare ? ((c - base) / base) * 100 : c]);
        const first = part[0][1];
        const last = part[part.length - 1][1];
        return {
          item,
          pts,
          color: compare ? SERIES[i % SERIES.length].color : last >= first ? UP : DOWN,
          dash: compare ? SERIES[i % SERIES.length].dash : undefined,
        };
      }),
    [items, days, compare],
  );

  if (!compare) {
    const item = items[0];
    const up = item.change >= 0;
    const stats: [string, string | null][] = [
      ['Eröffnung', item.open != null ? money(item.open, item.currency) : null],
      ['Hoch', item.high != null ? money(item.high, item.currency) : null],
      ['Tief', item.low != null ? money(item.low, item.currency) : null],
      ['Volumen', item.volume != null ? item.volume.toLocaleString('de-DE', { notation: 'compact', maximumFractionDigits: 1 }) : null],
    ];
    const shown = stats.filter(([, v]) => v != null);
    return (
      <div className="stock-card">
        <div className="stock-head">
          <span className="stock-symbol">{item.symbol}</span>
          {item.name && <span className="stock-name">{item.name}</span>}
          <span className="stock-exch">{[item.exchange, item.currency].filter(Boolean).join(' · ')}</span>
        </div>
        <div className="stock-price">
          <span className="stock-now">{money(item.price, item.currency)}</span>
          <span className={`stock-delta ${up ? 'up' : 'down'}`}>
            {up ? '▲' : '▼'} {num(Math.abs(item.change))}
            {item.changePct != null && ` (${num(Math.abs(item.changePct))} %)`}
          </span>
        </div>
        <Tabs value={range} onChange={setRange} />
        <Chart
          lines={lines}
          area
          unit={(v) => num(v, v >= 100 ? 0 : 2)}
          label={`Kursverlauf ${item.symbol}, aktuell ${money(item.price, item.currency)}`}
        />
        <Axis pts={lines[0].pts} />
        {shown.length > 0 && (
          <div className="stock-stats">
            {shown.map(([k, v]) => (
              <div key={k}><span>{k}</span><span>{v}</span></div>
            ))}
          </div>
        )}
        <div className="stock-source">{stamp(item)}</div>
      </div>
    );
  }

  return (
    <div className="stock-card">
      <div className="stock-head">
        <span className="stock-name">Vergleich · Veränderung in %</span>
        <span className="stock-exch">{items.length} Aktien</span>
      </div>
      <Tabs value={range} onChange={setRange} />
      <Chart
        lines={lines}
        area={false}
        unit={(v) => `${Math.abs(v) < 0.05 ? '0' : v < 0 ? '−' : '+'}${num(Math.abs(v), 1)} %`.replace('0,0 %', '0 %')}
        label={`Vergleich der Kursveränderung: ${lines
          .map((l) => `${l.item.symbol} ${pct(l.pts[l.pts.length - 1][1])}`)
          .join(', ')}`}
      />
      <Axis pts={lines[0].pts} />
      <div className="stock-table">
        <span>Symbol</span><span>Name</span><span>Heute</span><span>Zeitraum</span>
        {lines.map((l) => (
          <div key={l.item.symbol} className="stock-row">
            <span style={{ color: l.color }}>{l.item.symbol}</span>
            <span>{l.item.name ?? ''}</span>
            <span className={l.item.change >= 0 ? 'up' : 'down'}>{l.item.changePct != null ? pct(l.item.changePct) : '–'}</span>
            <span className={l.pts[l.pts.length - 1][1] >= 0 ? 'up' : 'down'}>{pct(l.pts[l.pts.length - 1][1])}</span>
          </div>
        ))}
      </div>
      <div className="stock-source">{stamp(items[0])}</div>
    </div>
  );
}
