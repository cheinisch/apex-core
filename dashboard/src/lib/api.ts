import type { ActivityEvent, Agent, ChatMessage, SystemInfo, Task, Weather } from './types';
import * as mock from './mock';

/**
 * Dünne API-Schicht zum Apex-Core.
 * Ist kein Core erreichbar (oder VITE_USE_MOCK=true), werden Demo-Daten geliefert,
 * damit das Dashboard immer startet.
 */
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
const FORCE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

let online: boolean | null = FORCE_MOCK ? false : null;

async function get<T>(path: string, fallback: () => T): Promise<T> {
  if (online === false) return fallback();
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

export const api = {
  isDemo: () => online !== true,
  agents: () => get<Agent[]>('/agents', () => mock.agents),
  tasks: () => get<Task[]>('/tasks', () => mock.tasks),
  activity: () => get<ActivityEvent[]>('/activity', () => mock.activity),
  system: () => get<SystemInfo>('/system', mock.system),
  weather: () => get<Weather>('/weather', () => mock.weather),

  async send(text: string): Promise<ChatMessage> {
    const at = new Date().toISOString();
    if (online !== false) {
      try {
        const res = await fetch(`${BASE}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (res.ok) return (await res.json()) as ChatMessage;
      } catch {
        /* fällt auf Demo zurück */
      }
    }
    await new Promise((r) => setTimeout(r, 1200));
    return { id: crypto.randomUUID(), from: 'apex', text: 'Demo-Antwort – der Apex-Core ist noch nicht verbunden.', at };
  },
};
