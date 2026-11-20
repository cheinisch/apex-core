import { Router } from 'express';
import { MAX_PROFILE, readProfile, writeProfile } from '../profileStore.js';
import { assistProfile, type AssistTurn } from '../profileAssistant.js';
import { answerInterview, MAX_DYNAMIC, startInterview, TOPICS } from '../profileInterview.js';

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

/** Geführter Modus: erste Frage. */
profileRouter.post('/profile/interview/start', (_req, res) => {
  res.json(startInterview());
});

/** Geführter Modus: Antwort zur aktuellen Frage einarbeiten (`answer` null = übersprungen); liefert die nächste Frage. */
profileRouter.post('/profile/interview/answer', async (req, res) => {
  const b = req.body ?? {};
  const step = b.step;
  if (!Number.isInteger(step) || step < 0 || step >= TOPICS.length + MAX_DYNAMIC) {
    return res.status(400).json({ error: 'ungültiger Schritt' });
  }
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  const question = typeof b.question === 'string' ? b.question.trim() : '';
  if (!title || title.length > 80 || !question || question.length > 300) {
    return res.status(400).json({ error: 'Titel oder Frage fehlt oder ist zu lang' });
  }
  const draft = typeof b.draft === 'string' ? b.draft : '';
  if (draft.length > MAX_PROFILE) return res.status(400).json({ error: `Höchstens ${MAX_PROFILE} Zeichen` });
  const answer = typeof b.answer === 'string' ? b.answer : null;
  if (answer && answer.length > 2000) return res.status(400).json({ error: 'Antwort ist zu lang (max. 2000 Zeichen)' });
  const asked: string[] = (Array.isArray(b.asked) ? b.asked : [])
    .filter((q: unknown): q is string => typeof q === 'string')
    .slice(0, 30)
    .map((q: string) => q.slice(0, 300));
  try {
    res.json(await answerInterview({ step, title, question, answer, draft, asked }));
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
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
