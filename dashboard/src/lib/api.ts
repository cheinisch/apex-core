import { newId } from './id';
import type { ActivityEvent, Agent, AgendaData, Conversation, GeocodeResult, Memory, StoredMessage, SystemInfo, ScheduledMessage, Task, TaskRun, TaskFlow, TelegramStatus, PushStatus, Warnings, Aurora, Astronomy, Launches, Weather, VaneStatus, ProfileDoc, ProfileAssistReply, NextcloudStatus, NextcloudCalendars, Project, ProjectStatus, MailStatus, MailSummary, MailMessage, ProfileInterviewStep, NetworkInterfaces, AuthStatus, AccountInfo, NotificationList, NewsFeed, McpServer, McpTool, TtsStatus, TtsStats, TtsRun } from './types';

// Anmelde-Routen, die ohne Sitzung erreichbar sind (kein Anmeldefenster-Auslöser bei Fehlern dort).
const PUBLIC_AUTH = ['/auth/status', '/auth/login', '/auth/setup', '/auth/logout'];
import type { OllamaModel, OllamaState } from './ollama';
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
    if (res.status === 401) window.dispatchEvent(new Event('apex:auth-required'));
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

/**
 * Aufruf, der bei Fehlern eine Meldung des Cores durchreicht (z. B. "Kein Modell gewählt").
 * Wirft bei Fehlern – anders als `get`, das auf Demo-Daten zurückfällt.
 */
async function coreJson<T>(path: string, init?: RequestInit): Promise<T> {
  if (FORCE_MOCK) throw new Error('Demo-Modus – kein Apex-Core');
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers as Record<string, string> | undefined) },
  });
  if (res.status === 401 && !PUBLIC_AUTH.some((p) => path.startsWith(p))) window.dispatchEvent(new Event('apex:auth-required'));
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Fehler ${res.status}`);
  return body as T;
}

export const api = {
  isDemo: () => online !== true,

  /**
   * Eigener Erreichbarkeits-Check gegen den Core (`GET /healthz`, über nginx/Vite nach `/api/` durchgereicht).
   * Bewusst getrennt von `isDemo()`/`online` oben: einzelne Routen sind im Core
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
  /** Verbindung zu Vane prüfen (über den Core); wirft mit der Fehlermeldung, wenn nicht erreichbar. */
  vaneStatus: () => coreJson<VaneStatus>('/vane/status'),
  firecrawlStatus: () => coreJson<{ results: number }>('/firecrawl/status'),
  firecrawlKey: () => coreJson<{ hasKey: boolean; keyMissing: boolean }>('/firecrawl/key'),
  firecrawlSaveKey: (key: string) =>
    coreJson<{ hasKey: boolean; keyMissing: boolean }>('/firecrawl/key', { method: 'PUT', body: JSON.stringify({ key }) }),
  firecrawlDeleteKey: () => coreJson<unknown>('/firecrawl/key', { method: 'DELETE' }),
  ttsStatus: (provider: 'voicebox' | 'openai') => coreJson<TtsStatus>(`/tts/status?provider=${provider}`),
  transcribe: (audio: Blob) =>
    coreJson<{ text: string }>('/stt/transcribe', { method: 'POST', body: audio, headers: { 'Content-Type': audio.type || 'audio/webm' } }),
  openaiSttKey: () => coreJson<{ hasKey: boolean; keyMissing: boolean }>('/stt/openai/key'),
  openaiSttSaveKey: (key: string) =>
    coreJson<{ hasKey: boolean; keyMissing: boolean }>('/stt/openai/key', { method: 'PUT', body: JSON.stringify({ key }) }),
  openaiSttDeleteKey: () => coreJson<unknown>('/stt/openai/key', { method: 'DELETE' }),
  openaiTtsKey: () => coreJson<{ hasKey: boolean; keyMissing: boolean }>('/tts/openai/key'),
  openaiTtsSaveKey: (key: string) =>
    coreJson<{ hasKey: boolean; keyMissing: boolean }>('/tts/openai/key', { method: 'PUT', body: JSON.stringify({ key }) }),
  openaiTtsDeleteKey: () => coreJson<unknown>('/tts/openai/key', { method: 'DELETE' }),
  ttsStats: () => coreJson<TtsStats>('/tts/stats'),
  /** Text sprechen lassen: liefert das Audio und die Messung des Laufs (aus den Kopfzeilen des Cores). */
  /** Wie `ttsSpeak`, aber die Antwort wird gelesen, während das Audio noch ankommt. */
  ttsStream: async (provider: 'voicebox' | 'openai', text: string, voice: string | undefined, language: string | undefined, signal: AbortSignal): Promise<Response> => {
    if (FORCE_MOCK) throw new Error('Demo-Modus – kein Apex-Core');
    const res = await fetch(`${BASE}/tts/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, text, voice, language, stream: true }),
      signal,
    });
    if (res.status === 401) window.dispatchEvent(new Event('apex:auth-required'));
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Fehler ${res.status}`);
    }
    return res;
  },
  ttsSpeak: async (provider: 'voicebox' | 'openai', text: string, voice?: string, language?: string): Promise<{ audio: Blob; run: Pick<TtsRun, 'genMs' | 'audioMs' | 'rtf' | 'coldStart' | 'chars'> }> => {
    if (FORCE_MOCK) throw new Error('Demo-Modus – kein Apex-Core');
    const res = await fetch(`${BASE}/tts/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, text, voice, language }),
    });
    if (res.status === 401) window.dispatchEvent(new Event('apex:auth-required'));
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Fehler ${res.status}`);
    }
    const num = (k: string) => {
      const v = res.headers.get(k);
      return v ? Number(v) : null;
    };
    return {
      audio: await res.blob(),
      run: {
        genMs: num('X-Tts-Gen-Ms') ?? 0,
        audioMs: num('X-Tts-Audio-Ms'),
        rtf: num('X-Tts-Rtf'),
        coldStart: res.headers.get('X-Tts-Cold') === '1',
        chars: num('X-Tts-Chars') ?? text.length,
      },
    };
  },
  networkInterfaces: () => coreJson<NetworkInterfaces>('/network/interfaces'),
  authStatus: () => coreJson<AuthStatus>('/auth/status'),
  authSetup: (username: string, password: string) =>
    coreJson<{ username: string }>('/auth/setup', { method: 'POST', body: JSON.stringify({ username, password }) }),
  authLogin: (username: string, password: string) =>
    coreJson<{ username: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  authLogout: () => coreJson<void>('/auth/logout', { method: 'POST' }),
  authAccount: () => coreJson<AccountInfo>('/auth/account'),
  authUpdateAccount: (body: { username?: string; email?: string; currentPassword: string; newPassword?: string }) =>
    coreJson<{ username: string; email: string | null }>('/auth/account', { method: 'PATCH', body: JSON.stringify(body) }),
  /** Anzeigenamen setzen (leer entfernt ihn); ohne Passwort, weil nur der Name geändert wird. */
  authSetDisplayName: (displayName: string) =>
    coreJson<AccountInfo>('/auth/display-name', { method: 'POST', body: JSON.stringify({ displayName }) }),
  authRevokeSession: (id: string) => coreJson<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Telegram-Status (ohne Token); ohne Core gilt „nicht verbunden“. */
  telegramStatus: () => get<TelegramStatus>('/telegram/status', () => mock.telegram),
  telegramConnect: (token: string, chatId: string) =>
    coreJson<TelegramStatus>('/telegram', { method: 'POST', body: JSON.stringify({ token, chatId }) }),
  embedTest: () => coreJson<{ ok: boolean; model: string; dim: number }>('/memories/embedding/test', { method: 'POST' }),
  telegramTest: () => coreJson<{ ok: boolean }>('/telegram/test', { method: 'POST' }),
  telegramDisconnect: () => coreJson<unknown>('/telegram', { method: 'DELETE' }),
  /** Push-Status (ohne Schlüssel); ohne Core gilt „nicht eingerichtet“. */
  pushStatus: () => get<PushStatus>('/push', () => mock.push),
  /** Service-Account-Schlüssel (Inhalt der JSON-Datei) speichern; der Core prüft ihn vorher bei Google. */
  pushConnect: (serviceAccount: string) =>
    coreJson<PushStatus>('/push', { method: 'POST', body: JSON.stringify({ serviceAccount }) }),
  pushTest: () => coreJson<{ sent: number; failed: number }>('/push/test', { method: 'POST' }),
  pushDisconnect: () => coreJson<unknown>('/push', { method: 'DELETE' }),
  tasks: () => get<Task[]>('/tasks', () => mock.tasks),
  runningTasks: () => get<TaskRun[]>('/tasks/running', () => []),
  /** Heutige Nextcloud-Termine und offene Nextcloud-Aufgaben; ohne Verbindung, Freigabe oder Core einfach leer. */
  agenda: (list?: string) => get<AgendaData>(list ? `/agenda?list=${encodeURIComponent(list)}` : '/agenda', () => ({ configured: false, events: [], tasks: [] })),
  activity: () => get<ActivityEvent[]>('/activity', () => mock.activity),
  system: () => get<SystemInfo>('/system', mock.system),
  weather: (lat: number, lon: number) => get<Weather>(`/weather?lat=${lat}&lon=${lon}`, () => mock.weather),

  /** DWD- und Bevölkerungsschutz-Warnungen für einen Ort; ohne Core/apex-tools einfach leer. */
  warnings: (lat: number, lon: number) =>
    get<Warnings>(`/warnings?lat=${lat}&lon=${lon}`, () => ({ dwd: [], bund: [] })),

  /** Nordlicht-Lage (NOAA SWPC über apex-tools); wirft mit der Fehlermeldung, wenn nicht erreichbar oder abgeschaltet. */
  aurora: () => coreJson<Aurora>('/aurora'),

  /** Astronomie für den Heimatstandort (Mond, Sonne, Planeten, Milchstraße, Meteore); wirft ohne Standort oder wenn abgeschaltet. */
  astronomy: () => coreJson<Astronomy>('/astronomy'),

  /** Nachrichten-Feeds des News-Agenten (Einstellungen → Nachrichten). Schreibende Aufrufe werfen mit der Meldung des Cores. */
  newsFeeds: () => get<NewsFeed[]>('/news/feeds', () => mock.newsFeeds),
  /** Prüft die Adresse im Core (muss ein lesbarer RSS-/Atom-Feed sein); ohne Namen gilt der Titel des Feeds. */
  newsFeedAdd: (url: string, name?: string) =>
    coreJson<NewsFeed>('/news/feeds', { method: 'POST', body: JSON.stringify({ url, ...(name ? { name } : {}) }) }),
  newsFeedUpdate: (id: string, patch: { name?: string; url?: string; active?: boolean }) =>
    coreJson<NewsFeed>(`/news/feeds/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  newsFeedDelete: (id: string) => coreJson<void>(`/news/feeds/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /** Fremde MCP-Server (Einstellungen → MCP-Server). Schreibende Aufrufe werfen mit der Meldung des Cores. */
  mcpServers: () => get<McpServer[]>('/mcp-servers', () => mock.mcpServers),
  mcpServerAdd: (server: { name: string; url: string; token?: string; allowWrite: boolean }) =>
    coreJson<McpServer>('/mcp-servers', { method: 'POST', body: JSON.stringify(server) }),
  mcpServerUpdate: (name: string, patch: { url?: string; token?: string; allowWrite?: boolean }) =>
    coreJson<McpServer>(`/mcp-servers/${encodeURIComponent(name)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  mcpServerDelete: (name: string) => coreJson<void>(`/mcp-servers/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  mcpServerTest: (name: string) => coreJson<{ tools: McpTool[] }>(`/mcp-servers/${encodeURIComponent(name)}/test`, { method: 'POST' }),

  /** Anstehende Raketenstarts (Launch Library 2); wirft, wenn nicht erreichbar oder abgeschaltet. */
  launches: () => coreJson<Launches>('/launches'),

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

  // --- Ollama (läuft komplett über den Core) ---

  /** Zustand des Chat-Modells; `null`, wenn der Core nicht antwortet. */
  async ollamaStatus(): Promise<OllamaState | null> {
    try {
      return await coreJson<OllamaState>('/ollama/status');
    } catch {
      return null;
    }
  },

  /** Modelle samt Fähigkeiten und Ollama-Version. Wirft mit der Meldung des Cores bei Fehlern. */
  ollamaModels: () => coreJson<{ version: string | null; models: OllamaModel[] }>('/ollama/models'),

  // --- Chat (Antworten laufen als Job im Core weiter) ---

  /** Startet eine Antwort im Gespräch. Wirft mit der Meldung des Cores (z. B. kein Modell, läuft schon). */
  chatStart: (conversationId: string, text: string, location?: { lat: number; lon: number }) =>
    coreJson<{ ok: boolean }>(`/chat/${conversationId}`, { method: 'POST', body: JSON.stringify({ text, location }) }),

  /** Stoppt die laufende Antwort; der bisherige Text wird im Core gespeichert. */
  async chatStop(conversationId: string): Promise<void> {
    try {
      await coreJson(`/chat/${conversationId}/stop`, { method: 'POST' });
    } catch {
      /* nichts laufen – egal */
    }
  },

  /**
   * Verfolgt eine Antwort per Server-Sent-Events. Zuerst kommt `snapshot` mit dem bisherigen Stand,
   * danach `phase`, `token`, `tool`, `error` und zuletzt `done`. Schließt die Verbindung nur den
   * Stream, nicht den Job im Core.
   */
  async chatStream(
    conversationId: string,
    signal: AbortSignal,
    onEvent: (name: string, data: Record<string, unknown>) => void,
  ): Promise<void> {
    if (FORCE_MOCK) throw new Error('Demo-Modus – kein Apex-Core');
    const res = await fetch(`${BASE}/chat/${conversationId}/stream`, { headers: { Accept: 'text/event-stream' }, signal });
    if (!res.ok || !res.body) throw new Error(`Stream ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, end);
        buf = buf.slice(end + 2);
        let name = 'message';
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) name = line.slice(7);
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (data) onEvent(name, JSON.parse(data) as Record<string, unknown>);
      }
    }
  },

  // --- Unterhaltungen & Nachrichten (werden im Apex-Core in SQLite gespeichert) ---

  /** Legt eine neue Unterhaltung an. Gibt null zurück, wenn kein Core erreichbar ist. */
  createConversation: (title?: string) => post<Conversation>('/conversations', { title }),

  /** Historie für die Seitenleiste unter /chat. Ohne Core: leer. */
  conversations: () => get<Conversation[]>('/conversations', () => []),

  /** Benennt eine Unterhaltung um. */
  updateConversationTitle: (conversationId: string, title: string) =>
    patch<Conversation>(`/conversations/${conversationId}`, { title }),

  /** Ordnet einen Chat einem Projekt zu (`null` = kein Projekt). */
  setConversationProject: (conversationId: string, projectId: string | null) =>
    patch<Conversation>(`/conversations/${conversationId}`, { projectId }),

  /** Löscht eine Unterhaltung samt ihrer Nachrichten. */
  async deleteConversation(conversationId: string): Promise<void> {
    if (FORCE_MOCK) return;
    try {
      await fetch(`${BASE}/conversations/${conversationId}`, { method: 'DELETE' });
    } catch {
      /* Core nicht erreichbar – lokal wird die Unterhaltung trotzdem aus der Liste entfernt */
    }
  },

  /** Nachrichten einer Unterhaltung. Ohne Core: leer. */
  messages: (conversationId: string) => get<StoredMessage[]>(`/conversations/${conversationId}/messages`, () => []),

  // --- Erinnerungen ("zweites Gehirn") ---

  memories: () => get<Memory[]>('/memories', () => mock.memories),

  async createMemory(input: { title: string; content: string; tags: string[]; projectId?: string | null }): Promise<Memory> {
    const saved = await post<Memory>('/memories', input);
    if (saved) return saved;
    const now = new Date().toISOString();
    const m: Memory = { id: newId(), ...input, source: 'manual', createdAt: now, updatedAt: now };
    mock.memories.unshift(m);
    return m;
  },

  /** Ordnet eine Erinnerung einem Projekt zu (`null` = global). */
  async setMemoryProject(id: string, projectId: string | null): Promise<Memory | null> {
    const saved = await patch<Memory>(`/memories/${id}`, { projectId });
    if (saved) return saved;
    const m = mock.memories.find((x) => x.id === id);
    if (m) m.projectId = projectId;
    return m ?? null;
  },

  // --- Einstellungen (liegen im Core in SQLite, nicht im Browser) ---

  /** Nextcloud-Status (ohne Passwort); ohne Core nicht verbunden. */
  nextcloud: () => get<NextcloudStatus>('/nextcloud', () => ({ configured: false, url: '', username: '' })),

  /** Verbindet Nextcloud: prüft die Zugangsdaten im Core und speichert sie. Wirft bei Fehlern. */
  connectNextcloud: (input: { url: string; username: string; password: string }) =>
    coreJson<NextcloudStatus & { calendars: string[] }>('/nextcloud', { method: 'POST', body: JSON.stringify(input) }),

  /** Prüft die gespeicherten Zugangsdaten erneut. Wirft bei Fehlern. */
  testNextcloud: () => coreJson<{ ok: boolean; calendars: string[] }>('/nextcloud/test', { method: 'POST' }),

  /** Alle Kalender und Aufgabenlisten samt Freigabe. Wirft bei Fehlern. */
  nextcloudCalendars: () => coreJson<NextcloudCalendars>('/nextcloud/calendars'),

  /** Setzt die Freigabe eines Kalenders (`events`) bzw. einer Aufgabenliste (`tasks`); beides aus nimmt sie zurück. */
  setNextcloudAccess: (input: { kind: 'events' | 'tasks'; id: string; read: boolean; write: boolean }) =>
    coreJson<unknown>('/nextcloud/access', { method: 'PUT', body: JSON.stringify(input) }),

  /** Trennt Nextcloud und entfernt die Zugangsdaten im Core. */
  async disconnectNextcloud(): Promise<void> {
    if (FORCE_MOCK) return;
    await fetch(`${BASE}/nextcloud`, { method: 'DELETE' });
  },

  /** „Wissen über mich“ (Markdown im Core); ohne Core leer. */
  profile: () => get<ProfileDoc>('/profile', () => ({ exists: false, content: '', updatedAt: null })),

  /** Assistent für „Wissen über mich“: schlägt eine geänderte Fassung vor, speichert nichts. */
  /** Geführter Modus: erste Frage. */
  profileInterviewStart: () => coreJson<ProfileInterviewStep>('/profile/interview/start', { method: 'POST' }),

  /** Geführter Modus: Antwort zur aktuellen Frage (null = übersprungen); liefert die nächste Frage und ggf. die neue Fassung. */
  profileInterviewAnswer: (input: { step: number; title: string; question: string; answer: string | null; draft: string; asked: string[] }) =>
    coreJson<ProfileInterviewStep>('/profile/interview/answer', { method: 'POST', body: JSON.stringify(input) }),

  profileAssist: (message: string, history: { role: 'user' | 'assistant'; content: string }[]) =>
    coreJson<ProfileAssistReply>('/profile/assist', { method: 'POST', body: JSON.stringify({ message, history }) }),

  /** Speichert „Wissen über mich“; leerer Text entfernt die Datei im Core. Wirft bei Fehlern. */
  saveProfile: (content: string) =>
    coreJson<ProfileDoc>('/profile', { method: 'PUT', body: JSON.stringify({ content }) }),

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

  // --- Postfach (IMAP, nur lesend; Zugangsdaten verschlüsselt im Core) ---

  mailStatus: () =>
    get<MailStatus>('/mail', () => ({ configured: false, keyMissing: false, host: '', port: 993, ssl: true, username: '' })),

  /** Prüft die Zugangsdaten am Postfach und speichert sie nur bei Erfolg. Wirft bei Fehlern. */
  connectMail: (input: { host: string; port: number; ssl: boolean; username: string; password: string }) =>
    coreJson<MailStatus & { folders: string[] }>('/mail', { method: 'POST', body: JSON.stringify(input) }),

  async disconnectMail(): Promise<void> {
    if (FORCE_MOCK) return;
    await fetch(`${BASE}/mail`, { method: 'DELETE' });
  },

  /** Neueste Nachrichten im Posteingang. Wirft bei Fehlern (z. B. nicht verbunden). */
  mailMessages: () => coreJson<MailSummary[]>('/mail/messages'),

  /** Eine Nachricht als Klartext. */
  mailMessage: (uid: number) => coreJson<MailMessage>(`/mail/messages/${uid}`),

  // --- Meldungen der Kommunikation (Web-Liste; die App liest dieselbe Liste mit channel=app) ---

  notifications: () => get<NotificationList>('/notifications?channel=web&limit=20', () => mock.notifications),
  /** Meldet dem Core, dass dieses Dashboard offen ist und welches Gespräch sichtbar ist (leer = keins). */
  presence: (clientId: string, conversationId: string | null) =>
    coreJson<void>('/presence', { method: 'POST', body: JSON.stringify({ clientId, conversationId }) }),
  notificationRead: (id: string) => post<unknown>(`/notifications/${encodeURIComponent(id)}/read`, {}),
  notificationsReadAll: () => post<unknown>('/notifications/read-all', {}),

  // --- Projekte (SQLite-Index und YAML-Beschreibung im Core) ---

  projects: () => get<Project[]>('/projects', () => mock.projects),
  project: (id: string) => get<Project | null>(`/projects/${id}`, () => mock.projects.find((p) => p.id === id) ?? null),

  async createProject(input: { name: string; description?: string; status?: ProjectStatus }): Promise<Project> {
    const saved = await post<Project>('/projects', input);
    if (saved) return saved;
    const now = new Date().toISOString();
    const p: Project = {
      id: newId(),
      name: input.name,
      status: input.status ?? 'aktiv',
      taskIds: [],
      progress: { done: 0, total: 0 },
      description: input.description ?? '',
      tasks: [],
      createdAt: now,
      updatedAt: now,
    };
    mock.projects.unshift(p);
    return p;
  },

  async updateProject(id: string, patchBody: { name?: string; status?: ProjectStatus; description?: string }): Promise<Project | null> {
    const saved = await patch<Project>(`/projects/${id}`, patchBody);
    if (saved) return saved;
    const p = mock.projects.find((x) => x.id === id);
    if (p) Object.assign(p, patchBody, { updatedAt: new Date().toISOString() });
    return p ?? null;
  },

  async deleteProject(id: string): Promise<void> {
    if (!FORCE_MOCK) {
      try {
        const res = await fetch(`${BASE}/projects/${id}`, { method: 'DELETE' });
        online = res.ok || res.status === 404;
        if (online) return;
      } catch {
        online = false;
      }
    }
    const i = mock.projects.findIndex((p) => p.id === id);
    if (i >= 0) mock.projects.splice(i, 1);
  },

  async linkProjectTask(projectId: string, taskId: string): Promise<Project | null> {
    const saved = await post<Project>(`/projects/${projectId}/tasks/${taskId}`, {});
    if (saved) return saved;
    const p = mock.projects.find((x) => x.id === projectId);
    const t = mock.tasks.find((x) => x.id === taskId);
    if (p && t && !p.taskIds.includes(taskId)) {
      p.taskIds.push(taskId);
      p.tasks = [...(p.tasks ?? []), t];
      p.progress = { done: p.tasks.filter((x) => x.done).length, total: p.tasks.length };
    }
    return p ?? null;
  },

  async unlinkProjectTask(projectId: string, taskId: string): Promise<Project | null> {
    if (!FORCE_MOCK) {
      try {
        const res = await fetch(`${BASE}/projects/${projectId}/tasks/${taskId}`, { method: 'DELETE' });
        if (res.ok) {
          online = true;
          return (await res.json()) as Project;
        }
      } catch {
        online = false;
      }
    }
    const p = mock.projects.find((x) => x.id === projectId);
    if (p) {
      p.taskIds = p.taskIds.filter((x) => x !== taskId);
      p.tasks = (p.tasks ?? []).filter((t) => t.id !== taskId);
      p.progress = { done: p.tasks.filter((t) => t.done).length, total: p.tasks.length };
    }
    return p ?? null;
  },

  /** Neuer Chat, der zum Projekt gehört. */
  createProjectChat: (projectId: string, title: string) => post<Conversation>('/conversations', { title, projectId }),

  // --- Nextcloud-Aufgaben in der Agenda ---

  async completeAgendaTask(uid: string): Promise<void> {
    await coreJson(`/agenda/tasks/${encodeURIComponent(uid)}/complete`, { method: 'POST' });
  },

  async deleteAgendaTask(uid: string): Promise<void> {
    await coreJson(`/agenda/tasks/${encodeURIComponent(uid)}`, { method: 'DELETE' });
  },

  // --- Aufgaben (Taskplaner) ---

  async createTask(input: { title: string; details?: string; due: string | null; flow?: TaskFlow; repeat?: Task['repeat']; action?: Task['action'] }): Promise<Task> {
    const saved = await post<Task>('/tasks', input);
    if (saved) return saved;
    const now = new Date().toISOString();
    const t: Task = { id: newId(), done: false, details: '', flow: { nodes: [], edges: [] }, ...input, createdAt: now, updatedAt: now };
    mock.tasks.unshift(t);
    return t;
  },

  async updateTask(id: string, patchBody: Partial<Pick<Task, 'title' | 'details' | 'due' | 'done' | 'flow' | 'repeat' | 'action'>>): Promise<void> {
    const saved = await patch<Task>(`/tasks/${id}`, patchBody);
    if (saved) return;
    const t = mock.tasks.find((x) => x.id === id);
    if (t) Object.assign(t, patchBody, { updatedAt: new Date().toISOString() });
  },

  scheduledMessages: () => get<ScheduledMessage[]>('/scheduled-messages', () => []),
  /** 404 heißt: schon gesendet oder gelöscht; die Liste wird danach ohnehin neu geladen. */
  async deleteScheduledMessage(id: string): Promise<void> {
    await fetch(`${BASE}/scheduled-messages/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  },
  async deleteTask(id: string): Promise<void> {
    if (!FORCE_MOCK) {
      try {
        const res = await fetch(`${BASE}/tasks/${id}`, { method: 'DELETE' });
        online = res.ok || res.status === 404;
        if (online) return;
      } catch {
        online = false;
      }
    }
    const i = mock.tasks.findIndex((t) => t.id === id);
    if (i >= 0) mock.tasks.splice(i, 1);
  },
};
