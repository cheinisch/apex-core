import { useSyncExternalStore } from 'react';
import { api } from './api';
import type { Effort } from './ollama';

export interface Settings {
  /** Basis-URL von Ollama, z. B. "http://192.168.1.20:11434". Wird vom Core genutzt, nicht vom Browser. */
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
  /** Basisadresse von Firecrawl, z. B. "http://172.16.2.40:3002". */
  firecrawlUrl: string;
  /** IP-Adresse oder Hostname der Vane-Instanz (Websuche), z. B. "172.16.2.32". */
  vaneHost: string;
  /** Port der Vane-Instanz, z. B. "3000". Leer = Standardport der Adresse. */
  vanePort: string;
  /** Gewähltes Vane-Chat-Modell (leer = Vorgabe des Tools-Dienstes). */
  vaneChatProvider: string;
  vaneChatModel: string;
  /** Gewähltes Vane-Embedding-Modell (leer = Vorgabe des Tools-Dienstes). */
  vaneEmbedProvider: string;
  vaneEmbedModel: string;
  /** Aktiver Anbieter der Sprachausgabe. */
  ttsProvider: 'voicebox' | 'openai';
  /** Basisadresse der OpenAI-kompatiblen Sprachausgabe, z. B. "http://172.16.2.30:8080/v1". */
  openaiTtsUrl: string;
  openaiTtsModel: string;
  openaiTtsVoice: string;
  /** Spracherkennung: im Browser, über Voicebox oder einen OpenAI-kompatiblen Dienst. */
  sttProvider: 'browser' | 'voicebox' | 'openai';
  openaiSttUrl: string;
  openaiSttModel: string;
  /** IP-Adresse oder Hostname von Voicebox (Sprachausgabe), z. B. "172.16.2.37". */
  voiceboxHost: string;
  /** Port von Voicebox, z. B. "17493". */
  voiceboxPort: string;
  /** Gewählte Stimme (Profil-ID in Voicebox); leer = noch keine gewählt. */
  voiceboxVoice: string;
  /** Sprache der Sprachausgabe (Kürzel, z. B. "de"); der Core nimmt Deutsch, wenn leer. */
  voiceboxLanguage: string;
  /** Embedding-Modell in Ollama für die Bedeutungssuche im Gedächtnis; leer = nur Textsuche. */
  embedModel: string;
  /** Adresse des Ollama für Embeddings (z. B. "http://192.168.1.30:11434"); leer = das Chat-Ollama. */
  embedUrl: string;
  /** Modell je Agent (Schlüssel = Agent-ID); fehlt ein Eintrag, gilt das Chat-Modell. */
  agentModels: Record<string, string>;
  /** Gedächtnis-Agent: nach jeder Antwort prüfen, ob etwas Wichtiges gespeichert werden soll. */
  autoMemory: boolean;
  /** „Wissen über mich“ im Chat-Kontext verwenden. */
  useProfile: boolean;
  /** Zeitzone für Termine und Aufgaben, IANA-Name (z. B. Europe/Berlin). */
  timezone: string;
  /** Wo fällige Aufgaben angezeigt werden: Telegram, Web-Oberfläche oder beides. */
  taskNotify: 'telegram' | 'web' | 'both';
  /** Routen-Anbieter: OSRM oder Valhalla. */
  routingProvider: 'osrm' | 'valhalla';
  /** Adresse des Routen-Anbieters; leer = öffentlicher Demo-Server (nur OSRM, nur Auto). */
  routingUrl: string;
  /** Fortbewegungsart: Auto, Fahrrad oder zu Fuß. */
  routingProfile: 'driving' | 'cycling' | 'walking';
  /** IPv4-Adresse der Netzwerkkarte für die Chromecast-Suche; leer = Standard. */
  chromecastInterface: string;
  /** Geocoder für den Routen-Agenten: Nominatim oder Photon. */
  geocoderProvider: 'nominatim' | 'photon';
  /** Adresse des Photon-Servers (nur bei Photon); Nominatim braucht keine Adresse. */
  geocoderUrl: string;
  /** Nordlicht-Quelle (NOAA SWPC) verwenden. */
  auroraEnabled: boolean;
  /** Kp-Schwelle (1 bis 9), ab der Apex Nordlicht meldet; in Mitteleuropa realistisch ab etwa 7. */
  auroraMinKp: number;
  /** Astronomie (Mond, Sterne, Planeten, Meteore) für den Heimatstandort berechnen. */
  astronomyEnabled: boolean;
  /** Anstehende Raketenstarts abfragen. */
  launchesEnabled: boolean;
  /** Anzahl angezeigter Raketenstarts (1 bis 10). */
  launchesLimit: number;
  /** Priorisierte Nextcloud-Aufgabenliste (Kennung) für die Agenda-Kachel; leer = alle Listen. */
  agendaList: string;
  /** Nextcloud-Aufgabenlisten (Kennungen), die in der Agenda nicht erscheinen. */
  agendaHidden: string[];
  /** Eigener Name des Assistenten; leer = „Apex“. */
  assistantName: string;
}

const DEFAULTS: Settings = {
  assistantName: '',
  ollamaUrl: '',
  model: '',
  availableModels: [],
  effort: 'medium',
  thinking: true,
  systemPrompt: 'Du bist Apex, ein hilfreicher persönlicher Assistent. Antworte knapp und auf Deutsch.',
  homeName: '',
  homeLat: null,
  homeLon: null,
  firecrawlUrl: '',
  vaneHost: '',
  vanePort: '',
  vaneChatProvider: '',
  vaneChatModel: '',
  vaneEmbedProvider: '',
  vaneEmbedModel: '',
  ttsProvider: 'voicebox',
  openaiTtsUrl: '',
  openaiTtsModel: '',
  openaiTtsVoice: '',
  sttProvider: 'browser',
  openaiSttUrl: '',
  openaiSttModel: '',
  voiceboxHost: '',
  voiceboxPort: '',
  voiceboxVoice: '',
  voiceboxLanguage: 'de',
  embedModel: '',
  embedUrl: '',
  agentModels: {},
  autoMemory: true,
  useProfile: true,
  timezone: 'Europe/Berlin',
  taskNotify: 'telegram',
  routingProvider: 'osrm',
  routingUrl: '',
  routingProfile: 'driving',
  chromecastInterface: '',
  geocoderProvider: 'nominatim',
  geocoderUrl: '',
  auroraEnabled: true,
  auroraMinKp: 7,
  astronomyEnabled: true,
  launchesEnabled: true,
  launchesLimit: 5,
  agendaList: '',
  agendaHidden: [],
};

/**
 * Einstellungen liegen im Apex-Core (SQLite, `GET`/`PATCH /settings`), nicht im Browser – so bleiben
 * sie auch bei einem anderen Gerät, Browser oder geleertem Profil erhalten. Beim Laden hier nur kurz
 * die Vorgabewerte, bis `hydrate()` die gespeicherten Werte vom Core nachgeladen hat (siehe `hydrated`
 * unten); ohne erreichbaren Core bleibt es bei den Vorgabewerten, nur für die laufende Sitzung im
 * Speicher.
 */
let current: Settings = DEFAULTS;
let hydrated = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

export function getSettings(): Settings {
  return current;
}

/** Ob die gespeicherten Einstellungen schon vom Core geladen wurden (oder der Versuch abgeschlossen ist). */
export function settingsHydrated(): boolean {
  return hydrated;
}

/**
 * Speichert einen Teil der Einstellungen. Das Promise löst erst auf, wenn der Core sie übernommen hat –
 * wichtig, wo danach Ollama mit der neuen Adresse abgefragt wird.
 */
export function saveSettings(patch: Partial<Settings>): Promise<void> {
  current = { ...current, ...patch };
  notify();
  return api.saveSettings(patch).then(() => undefined);
}

async function hydrate() {
  const stored = await api.settings();
  current = { ...DEFAULTS, ...stored } as Settings;
  hydrated = true;
  notify();
}
void hydrate();

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSettings,
  );
}

export function useSettingsHydrated(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    settingsHydrated,
  );
}

/** Anzeigename des Assistenten. */
export const assistantName = (s: Settings): string => s.assistantName?.trim() || 'Apex';
