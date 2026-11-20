/**
 * Telegram als Eingangskanal für Routenfragen. Der Bot holt Nachrichten per Long-Polling (`getUpdates`) ab
 * und verarbeitet nur Nachrichten aus dem konfigurierten Chat.
 *
 * Ablauf: Eine Routenfrage („Route nach Wiesbaden“) wird vorgemerkt, der Bot bittet um den aktuellen Standort.
 * Schickt der Nutzer seinen Standort (Büroklammer → Standort, oder der Knopf „Standort senden“), rechnet der
 * Routen-Agent ab dort und antwortet im Chat. Der Standort wird nur für diese Anfrage genutzt, nicht gespeichert
 * und nicht protokolliert. Offene Fragen liegen nur im Speicher und verfallen nach zehn Minuten.
 */
import { runRouteAgentInPython } from './agents/specialists.js';
import { call, sendTelegram, telegramConfig, type TelegramConfig } from './telegram.js';

const POLL_SECONDS = 25;
const PENDING_TTL_MS = 10 * 60_000;
const ROUTE_INTENT = /\b(route|routen|strecke|navigier\w*|fahr\w*|wie komme|weg nach)/i;

const REMOVE_KEYBOARD = { reply_markup: { remove_keyboard: true } };
const REQUEST_LOCATION = {
  reply_markup: {
    keyboard: [[{ text: 'Standort senden', request_location: true }]],
    one_time_keyboard: true,
    resize_keyboard: true,
  },
};

interface Update {
  update_id: number;
  message?: {
    chat: { id: number; username?: string };
    text?: string;
    location?: { latitude: number; longitude: number };
  };
}

/** Offene Routenfragen je Chat-ID. */
const pending = new Map<string, { query: string; expires: number }>();

function isConfiguredChat(chat: { id: number; username?: string }, configured: string): boolean {
  return String(chat.id) === configured || (!!chat.username && `@${chat.username}` === configured);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Nachrichten vor dem Start verwerfen: nur den Zählerstand holen, damit alte Anfragen nicht nachlaufen. */
async function skipBacklog(token: string): Promise<number> {
  const last = await call<Update[]>(token, 'getUpdates', { offset: -1, timeout: 0 });
  return last.length ? last[last.length - 1].update_id + 1 : 0;
}

async function handleText(chatKey: string, text: string): Promise<void> {
  if (!ROUTE_INTENT.test(text)) {
    await sendTelegram('Schreib z. B. „Route nach Wiesbaden“, dann frage ich nach deinem aktuellen Standort.');
    return;
  }
  pending.set(chatKey, { query: text, expires: Date.now() + PENDING_TTL_MS });
  await sendTelegram(
    'Dafür brauche ich deinen aktuellen Standort. Tippe unten auf „Standort senden“ oder hänge deinen Standort an.',
    REQUEST_LOCATION,
  );
}

async function handleLocation(chatKey: string, lat: number, lon: number): Promise<void> {
  const open = pending.get(chatKey);
  pending.delete(chatKey);
  if (!open || open.expires < Date.now()) {
    await sendTelegram(
      'Ich habe gerade keine Routenfrage offen. Schreib z. B. „Route nach Wiesbaden“.',
      REMOVE_KEYBOARD,
    );
    return;
  }
  try {
    const result = await runRouteAgentInPython(open.query, { lat, lon });
    await sendTelegram(result.answer || 'Dazu habe ich keine Antwort.', REMOVE_KEYBOARD);
  } catch (e) {
    await sendTelegram(`Die Route konnte nicht berechnet werden: ${(e as Error).message}`, REMOVE_KEYBOARD);
  }
}

async function handleUpdate(update: Update, cfg: TelegramConfig): Promise<void> {
  const msg = update.message;
  if (!msg || !isConfiguredChat(msg.chat, cfg.chatId)) return;
  const chatKey = String(msg.chat.id);
  try {
    if (msg.location) {
      await handleLocation(chatKey, msg.location.latitude, msg.location.longitude);
    } else if (msg.text) {
      await handleText(chatKey, msg.text);
    }
  } catch (e) {
    console.warn(`[telegram] Nachricht nicht verarbeitet: ${(e as Error).message}`);
  }
}

async function loop(): Promise<void> {
  let state: { token: string; offset: number } | null = null;
  for (;;) {
    const cfg = telegramConfig();
    if (!cfg) {
      state = null;
      await sleep(10_000);
      continue;
    }
    try {
      if (!state || state.token !== cfg.token) {
        state = { token: cfg.token, offset: await skipBacklog(cfg.token) };
      }
      const updates = await call<Update[]>(
        cfg.token,
        'getUpdates',
        { offset: state.offset, timeout: POLL_SECONDS, allowed_updates: ['message'] },
        (POLL_SECONDS + 15) * 1000,
      );
      for (const update of updates) {
        state.offset = update.update_id + 1;
        void handleUpdate(update, cfg);
      }
    } catch (e) {
      console.warn(`[telegram] Abruf fehlgeschlagen: ${(e as Error).message}`);
      await sleep(5_000);
    }
  }
}

/** Startet den Empfang im Hintergrund. Ohne verbundenen Bot wartet die Schleife und prüft dann erneut. */
export function startTelegramInbox(): void {
  void loop();
}
