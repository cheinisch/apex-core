export type AgentStatus = 'running' | 'idle' | 'error';
export type CoreState = 'standby' | 'listening' | 'thinking' | 'acting';

export interface AgentRun {
  at: string;
  task: string;
  ok: boolean;
  error?: string;
}

export interface VaneProviderInfo {
  name: string;
  chatModels: string[];
  embeddingModels: string[];
}

export interface VaneStatus {
  providers: number;
  chatModel: boolean;
  embedModel: boolean;
  /** Eingestelltes Chat-Modell (Anbieter + Modellname) */
  chat: { provider: string; model: string };
  /** Eingestelltes Embedding-Modell (Anbieter + Modellname) */
  embed: { provider: string; model: string };
  /** Alle Anbieter von Vane mit ihren Modellen */
  list: VaneProviderInfo[];
}

export interface TtsProfile {
  id: string;
  name: string;
  language: string;
}

/** Zustand von Voicebox (Sprachausgabe) samt Stimmen. */
export interface TtsStatus {
  reachable: boolean;
  healthy: boolean;
  modelLoaded: boolean;
  gpu: string | null;
  vramMb: number | null;
  backend: string | null;
  profiles: TtsProfile[];
}

/** Messung eines Sprachlaufs. */
export interface TtsRun {
  at: string;
  voice: string;
  language: string;
  chars: number;
  /** Dauer bis das Audio da war (ms) */
  genMs: number;
  /** Länge des Audios (ms) */
  audioMs: number | null;
  /** Erzeugungszeit / Audiolänge; unter 1 = schneller als Echtzeit */
  rtf: number | null;
  /** Modell war vorher nicht geladen */
  coldStart: boolean;
}

export interface TtsStats {
  runs: TtsRun[];
  /** Mittelwert über Läufe ohne Kaltstart */
  average: { count: number; genMs: number | null; rtf: number | null; charsPerSecond: number | null };
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  status: AgentStatus;
  task?: string;
  /** Beginn des laufenden Laufs (ISO), nur bei `running`. */
  startedAt?: string;
  model: string;
  lastRun: AgentRun | null;
}

/** Baustein eines Ablaufs. `config` hängt vom Typ ab (siehe lib/flowBlocks.ts). */
export interface FlowNode {
  id: string;
  type: string;
  x: number;
  y: number;
  config: Record<string, unknown>;
}

/** Verbindung zwischen zwei Bausteinen; `h` ist der Ausgang (Ja/Nein bei Bedingungen). */
export interface FlowEdge {
  s: string;
  t: string;
  h: 'default' | 'true' | 'false';
}

export interface TaskFlow {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

/** Aufgabe; `due` ist ein ISO-Zeitpunkt oder null (ohne Termin). */
/** Vorgemerkte Nachricht aus dem Chat (`GET /scheduled-messages`). */
export interface ScheduledMessage {
  id: string;
  conversationId: string;
  text: string;
  due: string;
  /** `text`: Wortlaut wird gesendet. `task`: Auftrag wird ausgeführt, das Ergebnis gesendet. */
  kind: 'text' | 'task';
}

export type TaskAction = 'remind' | 'briefing';

export interface TaskRepeat {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  /** Alle n Tage, Wochen, Monate bzw. Jahre. */
  interval: number;
  /** Nur wöchentlich: 1 = Montag … 7 = Sonntag. */
  days?: number[];
}

export interface Task {
  id: string;
  title: string;
  /** Freitext zu der Aufgabe, leer wenn es keinen gibt. */
  details: string;
  due: string | null;
  done: boolean;
  flow: TaskFlow;
  /** Wiederholung; `null`/fehlt = einmalig. */
  repeat?: TaskRepeat | null;
  /** Was zum Termin passiert: erinnern (Vorgabe) oder das Morgen-Briefing erstellen. */
  action?: TaskAction;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  from: 'user' | 'apex';
  text: string;
  at: string;
}

export type MessageRole = 'system' | 'user' | 'assistant' | 'error';

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  /** Projekt, zu dem der Chat gehört (sonst `null`). */
  projectId?: string | null;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  model?: string;
  createdAt: string;
}

/** „Wissen über mich“ (data/profile.md im Core). */
export interface ProfileDoc {
  exists: boolean;
  content: string;
  updatedAt: string | null;
}

/** Antwort des Profil-Assistenten: Text für den Nutzer und optional neue Fassung. */
export interface ProfileAssistReply {
  reply: string;
  content: string | null;
}

/** Nextcloud-Anbindung (CalDAV); ohne Passwort. */
export interface NextcloudStatus {
  configured: boolean;
  url: string;
  username: string;
}

/** Ein Kalender bzw. eine Aufgabenliste in Nextcloud mit der Freigabe für Apex (lesen/schreiben). */
export interface NextcloudCalendar {
  id: string;
  name: string;
  read: boolean;
  write: boolean;
}

export interface NextcloudCalendars {
  events: NextcloudCalendar[];
  tasks: NextcloudCalendar[];
}

/** Heutiger Termin aus Nextcloud (`GET /agenda`); Zeiten als ISO-Text. Vertrag wie core/src/nextcloud.rs. */
export interface AgendaEvent {
  uid: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  calendar: string;
}

/** Offene Nextcloud-Aufgabe (VTODO); `due` ist ein ISO-Zeitpunkt oder null. */
export interface AgendaTask {
  uid: string;
  title: string;
  due: string | null;
  dueText: string | null;
  done: boolean;
  calendar: string;
}

export interface AgendaData {
  configured: boolean;
  events: AgendaEvent[];
  tasks: AgendaTask[];
  eventsError?: string;
  tasksError?: string;
}

export interface Memory {
  id: string;
  title: string;
  content: string;
  tags: string[];
  source: string;
  createdAt: string;
  updatedAt: string;
  /** Projekt, dem die Erinnerung gehört; `null` = global. */
  projectId?: string | null;
}

export interface ActivityEvent {
  id: string;
  agent: string;
  tool: string;
  detail: string;
  durationMs: number;
  ok: boolean;
  /** Beginn des Laufs (ISO); fehlt bei Demo-Daten. */
  at?: string;
  model?: string;
  /** Fehlertext, wenn der Lauf scheiterte. */
  error?: string;
}

export interface SystemInfo {
  host: string;
  cpu: number;
  ram: number;
  model: string;
  /** GPU-Auslastung und VRAM in Prozent; fehlt, wenn der Core keine GPU messen kann. */
  gpu?: { util: number; vram: number } | null;
  services: { name: string; value: string; ok: boolean }[];
}

export interface Weather {
  tempC: number;
  place: string;
  summary: string;
}

export interface GeocodeResult {
  displayName: string;
  lat: number;
  lon: number;
}

/** DWD-Wetterwarnung (Sturm, Starkregen, Frost, ...), über Bright Sky. */
export interface WeatherAlert {
  event: string | null;
  severity: 'minor' | 'moderate' | 'severe' | 'extreme' | null;
  headline: string;
  description: string;
  instruction: string | null;
  onset: string | null;
  expires: string | null;
}

/** Bevölkerungsschutz-Warnung (MoWaS, KATWARN, BIWAPP, Hochwasser-Portal), über NINA/BBK. */
export interface BundWarning {
  id: string | null;
  provider: string | null;
  severity: string | null;
  headline: string;
  sent: string | null;
  onset: string | null;
}

export interface Warnings {
  dwd: WeatherAlert[];
  bund: BundWarning[];
}

/** Nordlicht-Lage von NOAA SWPC (Kp-Index, 3-Tage-Vorhersage, Sonnenwind). Zeiten sind UTC (ISO mit Z). */
export interface AuroraKpPoint {
  time: string;
  kp: number;
  /** true = gemessen, false = vorhergesagt */
  observed: boolean;
}

/** Astronomie für den Heimatstandort, offline berechnet (ephem). Zeiten sind UTC (ISO mit Z). */
export interface Astronomy {
  source: string;
  now: string;
  moon: {
    phase: string;
    illumination: number;
    waxing: boolean;
    ageDays: number;
    altitude: number;
    rise: string | null;
    set: string | null;
    nextFull: string;
    nextNew: string;
  };
  sun: {
    rise: string | null;
    set: string | null;
    darkStart: string | null;
    darkEnd: string | null;
    darkHours: number;
    moonFreeDarkHours: number;
  };
  planets: { name: string; visible: boolean; maxAltitude: number | null; bestTime: string | null; magnitude: number | null }[];
  milkyWay: { visible: boolean; maxAltitude: number | null; bestTime: string | null };
  meteors: { name: string; peak: string; daysUntil: number; zhr: number; moonIllumination: number; conditions: string; note: string | null }[];
}

/** Anstehender Raketenstart (Launch Library 2). Zeiten sind UTC; fehlende Angaben sind `null`. */
export interface Launch {
  name: string | null;
  net: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  status: string | null;
  statusName: string | null;
  provider: string | null;
  rocket: string | null;
  mission: string | null;
  missionType: string | null;
  description: string | null;
  pad: string | null;
  location: string | null;
  country: string | null;
  probability: number | null;
  webcastLive: boolean;
  image: string | null;
}

export interface Launches {
  source: string;
  fetchedAt: string;
  /** true, wenn die Quelle gerade nicht antwortet und der letzte Stand gezeigt wird */
  stale: boolean;
  launches: Launch[];
}

export interface Aurora {
  source: string;
  kpNow: { kp: number | null; time: string | null };
  forecast: AuroraKpPoint[];
  /** Höchster Kp der kommenden Stunden */
  peak: AuroraKpPoint | null;
  /** Fehlt, wenn NOAA den Sonnenwind gerade nicht liefert */
  solarWind: { bz: number | null; speed: number | null; time: string | null } | null;
  /** Ovation-Modell: Nordlicht-Wahrscheinlichkeit in % am Heimatstandort und im Band 2 bis 10° nördlich davon; fehlt ohne Standort oder Quelle */
  ovation: {
    observationTime: string | null;
    forecastTime: string | null;
    probability: number | null;
    northMax: number | null;
    northLatitude: number | null;
  } | null;
  /** Kp-Werte, ab denen Nordlicht am Heimatstandort sichtbar ist (am Nordhorizont bzw. über einem); `null` = auch Kp 9 reicht nicht. Fehlt ohne Standort. */
  visibility: { geomagneticLatitude: number; kpHorizon: number | null; kpOverhead: number | null } | null;
  minKp: number;
  /** true, sobald Vorhersage, aktueller Kp oder Sonnenwind die Schwelle erreichen */
  alert: boolean;
  /** true bei Echtzeit-Signal (Bz stark südwärts und schneller Sonnenwind) */
  live: boolean;
  reasons: string[];
}

/** Telegram-Anbindung ohne Token (der bleibt im Core). */
export interface SessionInfo {
  id: string;
  client: 'web' | 'app';
  userAgent: string | null;
  createdAt: string;
  lastUsed: string;
  expiresAt: string;
  current: boolean;
}

export interface AccountInfo {
  username: string;
  email: string | null;
  /** Anzeigename (z. B. „Christian Heinisch“), in der App und in Begrüßungen gezeigt. */
  displayName: string | null;
  sessions: SessionInfo[];
}

export interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
  username: string | null;
}

export interface NetworkInterfaces {
  interfaces: { name: string; ip: string }[];
  selected: string | null;
}

export interface TelegramStatus {
  configured: boolean;
  chatId: string | null;
  botName: string | null;
}

/** Push für die Android-App (Firebase Cloud Messaging) ohne Schlüssel (der bleibt im Core). Siehe `core/src/push.rs`. */
export interface PushStatus {
  configured: boolean;
  /** Der Core hat keinen `APEX_SECRET_KEY`: Schlüssel lassen sich nicht speichern. */
  keyMissing: boolean;
  projectId: string | null;
  clientEmail: string | null;
  /** Angemeldete Geräte mit Push-Token. */
  devices: number;
}

/** Wetterkarte im Chat (Codeblock `weather`, gebaut in core/src/tools.rs). */
export interface WeatherCardData {
  place: string;
  current: { tempC: number; summary: string; windKmh: number | null; humidity: number | null };
  hours: { time: string; tempC: number; summary: string; precipMm: number | null }[];
  days: { date: string; minC: number; maxC: number; summary: string; precipMm: number }[];
}

/** Aktienkarte im Chat (Codeblock `stock`, gebaut in core/src/cards.rs). */
export interface StockCardItem {
  symbol: string;
  name: string | null;
  exchange: string | null;
  currency: string;
  price: number;
  change: number;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  source: string | null;
  asOf: string | null;
  points: [string, number][];
}

export interface StockCardData {
  items: StockCardItem[];
}

export type ProjectStatus = 'aktiv' | 'pausiert' | 'abgeschlossen';

/** Projekt (Vertrag wie core/src/project_store.rs). Beschreibung und Aufgaben stehen nur im Detail. */
export interface Project {
  id: string;
  name: string;
  status: ProjectStatus;
  taskIds: string[];
  progress: { done: number; total: number };
  createdAt: string;
  updatedAt: string;
  description?: string;
  tasks?: Task[];
}

/** Beobachteter Artikel (Vertrag wie core/src/price_store.rs). Der Verlauf steht nur im Detail (`GET /prices/:id`). */
export interface PriceItem {
  id: string;
  name: string;
  url: string;
  shop: string | null;
  currency: string;
  targetPrice: number | null;
  intervalMinutes: number;
  active: boolean;
  createdAt: string;
  lastCheckedAt: string | null;
  lastPrice: number | null;
  lastError: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  dataPoints: number;
  history?: PricePoint[];
}

export interface PricePoint {
  at: string;
  price: number;
  available: boolean | null;
}

export interface MailStatus {
  configured: boolean;
  /** true, wenn APEX_SECRET_KEY im Core fehlt (dann wird nichts gespeichert). */
  keyMissing: boolean;
  host: string;
  port: number;
  ssl: boolean;
  username: string;
}

export interface MailSummary {
  uid: number;
  from: string;
  subject: string;
  date: string;
  unseen: boolean;
}

export interface MailMessage {
  uid: number;
  folder: string;
  from: string;
  subject: string;
  date: string;
  body: string;
  truncated: boolean;
}

export interface ProfileInterviewStep {
  /** Schritt-Nummer dieser Frage (ab 0). */
  step: number;
  title: string | null;
  question: string | null;
  /** Neue Fassung nach der letzten Antwort, oder null, wenn nichts eingearbeitet wurde. */
  content: string | null;
  done: boolean;
}

/** Meldung der Kommunikation (Telegram, Web-Oberfläche, App). Siehe `core/src/comm.rs`. */
export interface Notification {
  id: string;
  createdAt: string;
  kind: string;
  priority: 'low' | 'normal' | 'high';
  title: string;
  text: string;
  channels: ('telegram' | 'web' | 'app')[];
  telegram: 'sent' | 'failed' | 'skipped' | null;
  error: string | null;
  read: boolean;
  /** Gespräch zur Meldung; ein Klick öffnet es. */
  conversationId?: string | null;
}

export interface NotificationList {
  items: Notification[];
  unread: number;
}

/** Antwort von `GET /salutations`: kurze Begrüßung oder Verabschiedung zur Tageszeit. */
export interface Salutation {
  text: string;
  name: string | null;
  kind: 'greeting' | 'farewell';
  style: 'normal' | 'time';
  period: 'morning' | 'midday' | 'afternoon' | 'evening' | 'night';
  timezone: string;
  localTime: string;
}

/** Nachrichten-Feed (RSS/Atom) des News-Agenten, verwaltet unter Einstellungen → Nachrichten. */
export interface NewsFeed {
  id: string;
  name: string;
  url: string;
  active: boolean;
  createdAt: string;
}

/** Gerade laufende Aufgabe (Briefing, geplanter Auftrag). */
export interface TaskRun {
  id: string;
  title: string;
  startedAt: string;
}

/** Fremder MCP-Server, dessen Werkzeuge der Chat nutzen kann (ohne Token). */
export interface McpServer {
  name: string;
  url: string;
  hasToken: boolean;
  allowWrite: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  readOnly: boolean;
  /** Ob der Chat das Werkzeug nutzen darf. */
  offered: boolean;
}
