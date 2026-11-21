import { readSettings } from './settingsStore.js';
import { toolsGet } from './tools.js';

/** Gewählte Netzwerkkarte (IPv4-Adresse) aus den Einstellungen; leer = Standard. */
export function chromecastInterface(): string | null {
  const v = readSettings().chromecastInterface;
  return typeof v === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(v) ? v : null;
}

export interface ChromecastDevice { name: string; model: string | null; id: string | null; host: string | null; port: number }

/** Sucht Chromecasts über die gewählte Netzwerkkarte. */
export function discoverChromecast(timeout: number): Promise<{ devices: ChromecastDevice[] }> {
  const iface = chromecastInterface();
  const params = new URLSearchParams({ timeout: String(timeout) });
  if (iface) params.set('interface', iface);
  return toolsGet(`/chromecast?${params.toString()}`);
}

export function listNetworkInterfaces(): Promise<{ interfaces: { name: string; ip: string }[] }> {
  return toolsGet('/network/interfaces');
}
