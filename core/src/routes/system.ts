import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { Router } from 'express';
import { ollamaUrl, running, settingsModel } from '../ollama.js';

const execFileP = promisify(execFile);
export const systemRouter = Router();

/*
 * Systemwerte des Hosts. Der Core läuft in einem Container, liest aber /proc des Hosts (Kernel-Werte
 * sind nicht container-spezifisch). CPU wird im Hintergrund alle 5 s gemessen, damit die Anfrage
 * selbst nicht warten muss. GPU nur, wenn `nvidia-smi` im Container verfügbar ist – sonst `null`.
 */

let cpuPct = 0;
let prevCpu: { idle: number; total: number } | null = null;

function readCpu(): { idle: number; total: number } {
  const v = readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  const idle = (v[3] ?? 0) + (v[4] ?? 0); // idle + iowait
  const total = v.reduce((a, b) => a + b, 0);
  return { idle, total };
}

function sampleCpu() {
  try {
    const cur = readCpu();
    if (prevCpu) {
      const dt = cur.total - prevCpu.total;
      const di = cur.idle - prevCpu.idle;
      if (dt > 0) cpuPct = Math.round((1 - di / dt) * 100);
    }
    prevCpu = cur;
  } catch {
    /* kein /proc – bleibt bei 0 */
  }
}

export function startSystemSampler(): void {
  sampleCpu();
  setInterval(sampleCpu, 5000);
}

/** RAM-Belegung in Prozent; MemAvailable statt totalmem()-freemem(), weil Cache sonst als belegt zählt. */
function readRam(): number {
  const m = readFileSync('/proc/meminfo', 'utf8');
  const field = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(m)?.[1] ?? 0);
  const total = field('MemTotal');
  const avail = field('MemAvailable');
  return total ? Math.round((1 - avail / total) * 100) : 0;
}

async function readGpu(): Promise<{ util: number; vram: number } | null> {
  try {
    const { stdout } = await execFileP(
      'nvidia-smi',
      ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 2000 },
    );
    const [util, used, total] = stdout.trim().split('\n')[0].split(',').map((s) => Number(s.trim()));
    if ([util, used, total].some((n) => Number.isNaN(n))) return null;
    return { util, vram: total ? Math.round((used / total) * 100) : 0 };
  } catch {
    return null;
  }
}

async function serviceStatus(name: string, url: string) {
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) });
    return { name, value: r.ok ? 'online' : `Fehler ${r.status}`, ok: r.ok };
  } catch {
    return { name, value: 'offline', ok: false };
  }
}

systemRouter.get('/system', async (_req, res) => {
  const model = settingsModel();
  const base = ollamaUrl();
  const [gpu, tools, ollama] = await Promise.all([
    readGpu(),
    serviceStatus('Tools', process.env.APEX_TOOLS_URL ?? 'http://apex-tools:8081'),
    base ? running(base) : Promise.resolve(null),
  ]);

  const ollamaService = !base
    ? { name: 'Modell', value: 'nicht konfiguriert', ok: false }
    : !ollama?.reachable
      ? { name: 'Modell', value: 'Ollama offline', ok: false }
      : ollama.names.includes(model)
        ? { name: 'Modell', value: `${model} geladen`, ok: true }
        : { name: 'Modell', value: model ? `${model} nicht geladen` : 'kein Modell gewählt', ok: false };

  res.json({
    host: process.env.APEX_HOST_NAME ?? 'apex-node',
    cpu: cpuPct,
    ram: readRam(),
    model,
    gpu,
    services: [{ name: 'Core', value: 'online', ok: true }, ollamaService, tools],
  });
});
