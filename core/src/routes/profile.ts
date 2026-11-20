import { Router } from 'express';
import { MAX_PROFILE, readProfile, writeProfile } from '../profileStore.js';
import { assistProfile, type AssistTurn } from '../profileAssistant.js';

export const profileRouter = Router();

profileRouter.get('/profile', (_req, res) => {
  res.json(readProfile());
});

profileRouter.put('/profile', (req, res) => {
  const content = req.body?.content;
  if (typeof content !== 'string') return res.status(400).json({ error: 'content (Text) ist erforderlich' });
  if (content.length > MAX_PROFILE) return res.status(400).json({ error: `Höchstens ${MAX_PROFILE} Zeichen` });
  res.json(writeProfile(content));
});

/** Assistent: schlägt zu einer Nachricht eine geänderte Fassung vor (speichert nicht). */
profileRouter.post('/profile/assist', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) return res.status(400).json({ error: 'message ist erforderlich' });
  if (message.length > 2000) return res.status(400).json({ error: 'Nachricht ist zu lang (max. 2000 Zeichen)' });
  const history: AssistTurn[] = (Array.isArray(req.body?.history) ? req.body.history : [])
    .filter((t: unknown): t is AssistTurn => {
      const x = t as AssistTurn;
      return !!x && (x.role === 'user' || x.role === 'assistant') && typeof x.content === 'string';
    })
    .slice(-10)
    .map((t: AssistTurn) => ({ role: t.role, content: t.content.slice(0, 2000) }));
  try {
    res.json(await assistProfile(message, history));
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});
