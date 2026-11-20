import { Router } from 'express';
import { MAX_PROFILE, readProfile, writeProfile } from '../profileStore.js';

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
