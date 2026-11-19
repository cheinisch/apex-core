import { useEffect, useRef } from 'react';
import type { CoreState } from '../lib/types';

const ENERGY: Record<CoreState, number> = { standby: 0, listening: 1, thinking: 0.7, acting: 0.5 };

/** Organische Wireframe-Kugel, die sich je nach Zustand stärker bewegt. */
export function Orb({ state }: { state: CoreState }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef(0);
  target.current = ENERGY[state];

  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    let w = 0, h = 0, raf = 0, t = 0, rot = 0, active = 0;
    const LAT = 22, LON = 36;

    const size = () => {
      const dpr = devicePixelRatio || 1;
      const b = c.getBoundingClientRect();
      w = b.width; h = b.height;
      c.width = w * dpr; c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(size);
    ro.observe(c);
    size();

    const noise = (x: number, y: number, z: number) =>
      Math.sin(x * 2.1 + t) * 0.5 + Math.sin(y * 2.7 - t * 0.8) * 0.35 + Math.sin(z * 3.3 + t * 1.3) * 0.25;

    const frame = () => {
      active += (target.current - active) * 0.05;
      t += 0.012 + active * 0.03;
      rot += 0.003 + active * 0.004;
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.38;

      const glow = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.3);
      glow.addColorStop(0, 'rgba(60,140,255,.28)');
      glow.addColorStop(1, 'rgba(60,140,255,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.3, 0, Math.PI * 2); ctx.fill();

      const amp = 0.07 + active * 0.12;
      const cr = Math.cos(rot), sr = Math.sin(rot), ct = Math.cos(0.3), st = Math.sin(0.3);
      const grid: { x: number; y: number; z: number; u: number }[][] = [];
      for (let i = 0; i <= LAT; i++) {
        const row = [], phi = (Math.PI * i) / LAT;
        for (let j = 0; j <= LON; j++) {
          const th = (2 * Math.PI * j) / LON;
          let x = Math.sin(phi) * Math.cos(th), y = Math.cos(phi), z = Math.sin(phi) * Math.sin(th);
          const r = 1 + noise(x, y, z) * amp;
          x *= r; y *= r; z *= r;
          const x1 = x * cr - z * sr, z1 = x * sr + z * cr;
          const y1 = y * ct - z1 * st, z2 = y * st + z1 * ct;
          row.push({ x: cx + x1 * R, y: cy + y1 * R, z: z2, u: (x1 + 1.2) / 2.4 });
        }
        grid.push(row);
      }
      ctx.lineWidth = 0.7;
      const line = (p: (typeof grid)[0][0], q: (typeof grid)[0][0]) => {
        const u = Math.max(0, Math.min(1, (p.u + q.u) / 2));
        const a = 0.12 + ((p.z + q.z) / 2 + 1) * 0.28;
        ctx.strokeStyle = `rgba(${Math.round(79 + 85 * u)},${Math.round(214 - 107 * u)},255,${a})`;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      };
      for (let i = 0; i <= LAT; i++) for (let j = 0; j < LON; j++) line(grid[i][j], grid[i][j + 1]);
      for (let j = 0; j < LON; j++) for (let i = 0; i < LAT; i++) line(grid[i][j], grid[i + 1][j]);

      for (let k = 0; k < 70; k++) {
        const a = k * 2.399 + t * 0.2, rr = R * (1.12 + 0.06 * Math.sin(k + t));
        ctx.fillStyle = k % 3 ? 'rgba(79,214,255,.45)' : 'rgba(164,107,255,.5)';
        ctx.fillRect(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.98, 1.3, 1.3);
      }
      raf = requestAnimationFrame(frame);
    };
    frame();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return (
    <div className="orb">
      <div className="arc" />
      <div className="arc b" />
      <canvas ref={ref} />
    </div>
  );
}
