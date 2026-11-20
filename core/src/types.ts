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
}
