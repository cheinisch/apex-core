import { useSyncExternalStore } from 'react';
import type { Effort } from './ollama';

export interface Settings {
  /** Basis-URL von Ollama, z. B. "http://192.168.1.20:11434". Wird nur hier in den Einstellungen hinterlegt. */
  ollamaUrl: string;
  /** Gewähltes Modell, z. B. "llama3.2:3b" */
  model: string;
  /** In den Einstellungen als verfügbar markierte Modelle – nur diese erscheinen im Chat-Dropdown. */
  availableModels: string[];
  /** Denkaufwand für Modelle mit einstellbarem Thinking. */
  effort: Effort;
  /** Denken ein-/ausschalten (bei Modellen, die es unterstützen). */
  thinking: boolean;
  /** Optionaler System-Prompt für den Chat */
  systemPrompt: string;
  /** Anzeigename für den Heimatstandort, z. B. "Geisenheim". */
  homeName: string;
  /** Breitengrad des Heimatstandorts, für die Wetterabfrage. */
  homeLat: number | null;
  /** Längengrad des Heimatstandorts, für die Wetterabfrage. */
  homeLon: number | null;
}

const KEY = 'apex.settings';
const DEFAULTS: Settings = {
  ollamaUrl: '',
  model: '',
  availableModels: [],
  effort: 'medium',
  thinking: true,
  systemPrompt: 'Du bist Apex, ein hilfreicher persönlicher Assistent. Antworte knapp und auf Deutsch.',
  homeName: '',
  homeLat: null,
  homeLon: null,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let current = load();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return current;
}

export function saveSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* Speicher nicht verfügbar – Einstellungen gelten nur für diese Sitzung */
  }
  listeners.forEach((l) => l());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSettings,
  );
}
