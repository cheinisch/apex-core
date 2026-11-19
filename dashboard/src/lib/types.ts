export type AgentStatus = 'running' | 'idle' | 'waiting' | 'error';
export type CoreState = 'standby' | 'listening' | 'thinking' | 'acting';

export interface Agent {
  id: string;
  name: string;
  role: string;
  status: AgentStatus;
  task?: string;
  model: string;
}

export interface Task {
  id: string;
  time?: string;
  title: string;
  meta?: string;
  done: boolean;
}

export interface ChatMessage {
  id: string;
  from: 'user' | 'apex';
  text: string;
  at: string;
}

export interface ActivityEvent {
  id: string;
  agent: string;
  tool: string;
  detail: string;
  durationMs: number;
  ok: boolean;
}

export interface SystemInfo {
  host: string;
  cpu: number;
  ram: number;
  model: string;
  services: { name: string; value: string; ok: boolean }[];
}

export interface Weather {
  tempC: number;
  place: string;
  summary: string;
}
