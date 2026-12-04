export type MessageRole = 'system' | 'user' | 'assistant' | 'error';

/** Telegram-Anbindung ohne Token (Vertrag wie dashboard/src/lib/types.ts). */
export interface TelegramStatus {
  configured: boolean;
  chatId: string | null;
  botName: string | null;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  /** Projekt, zu dem der Chat gehört (sonst `null`). */
  projectId?: string | null;
}

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  model?: string;
  createdAt: string;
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

/** Baustein eines Ablaufs (Vertrag wie dashboard/src/lib/types.ts). */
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

/** Aufgabe (Vertrag wie dashboard/src/lib/types.ts). `due` ist ein ISO-Zeitpunkt oder null. */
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

/** Wetterkarte im Chat: steht als Codeblock `weather` mit JSON in der Antwort (siehe routes/chat.ts). */
export interface WeatherCardData {
  place: string;
  current: { tempC: number; summary: string; windKmh: number | null; humidity: number | null };
  hours: { time: string; tempC: number; summary: string; precipMm: number | null }[];
  days: { date: string; minC: number; maxC: number; summary: string; precipMm: number }[];
}

/** Aktienkarte im Chat: steht als Codeblock `stock` mit JSON in der Antwort (siehe routes/chat.ts). 1 bis 3 Aktien; ab 2 als Vergleich. */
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
  /** ISO-Zeitpunkt oder Datum des Kurses, falls bekannt. */
  asOf: string | null;
  /** Tagesschlusskurse, älteste zuerst: [Datum `YYYY-MM-DD`, Kurs]. */
  points: [string, number][];
}

export interface StockCardData {
  items: StockCardItem[];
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

/** Gerade laufende Aufgabe (Briefing, geplanter Auftrag). */
export interface TaskRun {
  id: string;
  title: string;
  startedAt: string;
}
