import { assistantName } from '../settingsStore.js';
import { Router } from 'express';
import { checkTelegramInput, clearTelegram, saveTelegram, sendTelegram, telegramConfig, verifyBot } from '../telegram.js';

/** Telegram-Anbindung: Status, Verbinden (Token wird geprüft), Testnachricht, Trennen. */
export const telegramRouter = Router();

function status() {
  const c = telegramConfig();
  return { configured: !!c, chatId: c?.chatId ?? null, botName: c?.botName ?? null };
}

/** Status ohne Token, z. B. für die Anzeige in den Einstellungen. */
telegramRouter.get('/telegram/status', (_req, res) => res.json(status()));

/** `{token, chatId}` → Status; prüft den Token bei Telegram, 400 bei ungültiger Eingabe, 502 wenn Telegram scheitert. */
telegramRouter.post('/telegram', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
  const problem = checkTelegramInput(token, chatId);
  if (problem) return res.status(400).json({ error: problem });
  try {
    const botName = await verifyBot(token);
    saveTelegram({ token, chatId, botName });
    res.json(status());
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Testnachricht an den gespeicherten Chat. */
telegramRouter.post('/telegram/test', async (_req, res) => {
  try {
    await sendTelegram(`${assistantName()} ist verbunden ✓`);
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Verbindung und gespeicherten Token entfernen. */
telegramRouter.delete('/telegram', (_req, res) => {
  clearTelegram();
  res.status(204).end();
});
