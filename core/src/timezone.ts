import { readSettings } from './settingsStore.js';

/**
 * Zeitzone des Nutzers (Einstellung `timezone`, IANA-Name wie Europe/Berlin). Ungültige oder fehlende
 * Werte fallen auf Europe/Berlin zurück.
 */
export const DEFAULT_TZ = 'Europe/Berlin';

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function appTimezone(): string {
  const tz = readSettings().timezone;
  return typeof tz === 'string' && tz && isValidTimezone(tz) ? tz : DEFAULT_TZ;
}
