import { useSyncExternalStore } from 'react';

/*
 * Zeitlich begrenzte Freigabe des Standorts für Routenfragen. Sie liegt nur im Speicher des Tabs und
 * endet nach 15 Minuten oder mit dem Neuladen. Der Standort selbst wird nirgends gespeichert.
 * Browser geben den Standort nur über HTTPS oder localhost heraus; sonst wird gar nicht gefragt.
 */
const DURATION_MS = 15 * 60 * 1000;
const ROUTE_QUESTION = /\b(route|strecke|navigier\w*|fahrzeit|wie komme?|weg (nach|zu[mr]?)|wie weit|wie lange (fahr|brauch)\w*)/i;

export type Position = { lat: number; lon: number };

let until = 0;
let pending: ((allowed: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** `true`, solange die Frage nach dem Standort offen ist. */
export const useLocationPrompt = (): boolean => useSyncExternalStore(subscribe, () => pending !== null);

export function answerLocationPrompt(allowed: boolean) {
  const resolve = pending;
  pending = null;
  notify();
  resolve?.(allowed);
}

const currentPosition = () =>
  new Promise<Position | undefined>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => resolve(undefined), // abgelehnt oder nicht ermittelbar: ohne Standort senden
      { timeout: 10_000, maximumAge: 60_000 },
    );
  });

/** Standort für diese Nachricht. Fragt bei einer Routenfrage ohne laufende Freigabe zuerst nach. */
export async function locationFor(text: string): Promise<Position | undefined> {
  if (!window.isSecureContext || !navigator.geolocation) return undefined;
  if (Date.now() >= until) {
    if (!ROUTE_QUESTION.test(text)) return undefined;
    const allowed = await new Promise<boolean>((resolve) => {
      pending = resolve;
      notify();
    });
    if (!allowed) return undefined;
    until = Date.now() + DURATION_MS;
  }
  return currentPosition();
}
