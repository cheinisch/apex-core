import type {
  ActivityEvent,
  Agent,
  ChatMessage,
  Conversation,
  GeocodeResult,
  Memory,
  MessageRole,
  StoredMessage,
  SystemInfo,
  Task,
  Warnings,
  Weather,
} from './types';
import * as mock from './mock';

/**
 * Dünne API-Schicht zum Apex-Core.
 * Ist kein Core erreichbar (oder VITE_USE_MOCK=true), werden Demo-Daten geliefert,
 * damit das Dashboard immer startet. `online` ist nur eine Anzeige (DEMO-Banner) –
 * ein einzelner Fehlschlag darf spätere Aufrufe nicht dauerhaft überspringen, sonst
 * bleibt das Dashboard nach einem kurzen Aussetzer (z. B. Container-Neustart) für den
 * Rest der Sitzung im Demo-Modus hängen, bis die Seite neu geladen wird.
 */
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const FORCE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

let online: boolean | null = FORCE_MOCK ? false : null;

async function get<T>(path: string, fallback: () => T): Promise<T> {
  if (FORCE_MOCK) return fallback();
  try {
    const res = await fetch(`${BASE}${path}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    online = true;
    return (await res.json()) as T;
  } catch {
    online = false;
    return fallback();
  }
}

async function post<T>(path: string, body: unknown): Promise<T | null> {
  if (FORCE_MOCK) return null;
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(String(res.status));
    online = true;
    return (await res.json()) as T;
  } catch {
    online = false;
    return null;
  }
}

async function patch<T>(path: string, body: unknown): Promise<T | null> {
  if (FORCE_MOCK) return null;
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(String(res.status));
    online = true;
    return (await res.json()) as T;
  } catch {
    online = false;
    return null;
  }
}

export const api = {
  isDemo: () => online !== true,

  /**
   * Eigener Erreichbarkeits-Check gegen den Core (`GET /healthz`, über nginx/Vite nach `/api/` durchgereicht).
   * Bewusst getrennt von `isDemo()`/`online` oben: `/agents`, `/tasks`, `/activity` und `/system` sind im Core
   * noch nicht implementiert und liefern deshalb immer 404, egal ob der Core läuft – `isDemo()` wäre also auch
   * bei laufendem Core meist "true" und damit kein verlässliches Online-Signal.
   */
  healthz: async (): Promise<boolean> => {
    if (FORCE_MOCK) return false;
    try {
      const res = await fetch(`${BASE}/healthz`);
      return res.ok;
    } catch {
      return false;
    }
  },
  agents: () => get<Agent[]>('/agents', () => mock.agents),
  tasks: () => get<Task[]>('/tasks', () => mock.tasks),
  activity: () => get<ActivityEvent[]>('/activity', () => mock.activity),
  system: () => get<SystemInfo>('/system', mock.system),
  weather: (lat: number, lon: number) => get<Weather>(`/weather?lat=${lat}&lon=${lon}`, () => mock.weather),

  /** DWD- und Bevölkerungsschutz-Warnungen für einen Ort; ohne Core/apex-tools einfach leer. */
  warnings: (lat: number, lon: number) =>
    get<Warnings>(`/warnings?lat=${lat}&lon=${lon}`, () => ({ dwd: [], bund: [] })),

  /** Adresse → Koordinaten (Nominatim/OpenStreetMap, über apex-tools). Wirft bei "nicht gefunden" oder Fehler. */
  async geocode(query: string): Promise<GeocodeResult> {
    try {
      const res = await fetch(`${BASE}/geocode?q=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' } });
      if (res.status === 404) throw new Error('Adresse nicht gefunden');
      if (!res.ok) throw new Error('Geocoding nicht erreichbar – später erneut versuchen');
      return (await res.json()) as GeocodeResult;
    } catch (e) {
      if (e instanceof Error && (e.message === 'Adresse nicht gefunden' || e.message.startsWith('Geocoding'))) throw e;
      throw new Error('Geocoding nicht erreichbar – später erneut versuchen');
    }
  },

  async send(text: string): Promise<ChatMessage> {
    const at = new Date().toISOString();
    if (!FORCE_MOCK) {
      try {
        const res = await fetch(`${BASE}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (res.ok) {
          online = true;
          return (await res.json()) as ChatMessage;
        }
        online = false;
      } catch {
        online = false;
      }
    }
    await new Promise((r) => setTimeout(r, 1200));
    return { id: crypto.randomUUID(), from: 'apex', text: 'Demo-Antwort – der Apex-Core ist noch nicht verbunden.', at };
  },

  // --- Unterhaltungen & Nachrichten (werden im Apex-Core in SQLite gespeichert) ---

  /** Legt eine neue Unterhaltung an. Gibt null zurück, wenn kein Core erreichbar ist. */
  createConversation: (title?: string) => post<Conversation>('/conversations', { title }),

  /** Historie für die Seitenleiste unter /chat. Ohne Core: leer. */
  conversations: () => get<Conversation[]>('/conversations', () => []),

  /** Benennt eine Unterhaltung um, z. B. mit dem automatisch erzeugten Titel zur ersten Frage. */
  updateConversationTitle: (conversationId: string, title: string) =>
    patch<Conversation>(`/conversations/${conversationId}`, { title }),

  /** Löscht eine Unterhaltung samt ihrer Nachrichten. */
  async deleteConversation(conversationId: string): Promise<void> {
    if (FORCE_MOCK) return;
    try {
      await fetch(`${BASE}/conversations/${conversationId}`, { method: 'DELETE' });
    } catch {
      /* Core nicht erreichbar – lokal wird die Unterhaltung trotzdem aus der Liste entfernt */
    }
  },

  /** Nachrichten einer Unterhaltung. Ohne Core: leer (Verlauf bleibt dann nur im Browser-Speicher). */
  messages: (conversationId: string) => get<StoredMessage[]>(`/conversations/${conversationId}/messages`, () => []),

  /** Speichert eine Nachricht. Ohne Core ein No-Op – der Chat funktioniert trotzdem weiter, nur ohne Verlauf. */
  async saveMessage(conversationId: string, role: MessageRole, content: string, model?: string): Promise<void> {
    await post(`/conversations/${conversationId}/messages`, { role, content, model });
  },

  // --- Erinnerungen ("zweites Gehirn") ---

  memories: () => get<Memory[]>('/memories', () => mock.memories),

  async createMemory(input: { title: string; content: string; tags: string[] }): Promise<Memory> {
    const saved = await post<Memory>('/memories', input);
    if (saved) return saved;
    const now = new Date().toISOString();
    const m: Memory = { id: crypto.randomUUID(), ...input, source: 'manual', createdAt: now, updatedAt: now };
    mock.memories.unshift(m);
    return m;
  },

  // --- Einstellungen (liegen im Core in SQLite, nicht im Browser) ---

  /** Gespeicherte Einstellungen; ohne Core leeres Objekt (Dashboard nutzt dann nur die lokalen Vorgabewerte). */
  settings: () => get<Record<string, unknown>>('/settings', () => ({})),

  /** Persistiert einen Teil der Einstellungen im Core; ohne Core ein No-Op (Settings bleiben nur für die Sitzung). */
  saveSettings: (settingsPatch: Record<string, unknown>) => patch<Record<string, unknown>>('/settings', settingsPatch),

  async deleteMemory(id: string): Promise<void> {
    if (!FORCE_MOCK) {
      try {
        const res = await fetch(`${BASE}/memories/${id}`, { method: 'DELETE' });
        online = res.ok || res.status === 404;
        if (online) return;
      } catch {
        online = false;
      }
    }
    const i = mock.memories.findIndex((m) => m.id === id);
    if (i >= 0) mock.memories.splice(i, 1);
  },
};
