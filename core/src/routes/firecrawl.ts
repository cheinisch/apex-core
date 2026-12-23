import { Router } from 'express';
import { firecrawlKey, firecrawlUrl } from '../search.js';
import { toolsPost } from '../tools.js';
import { openAiKeyRoutes } from './openaiKey.js';

export const firecrawlRouter = Router();

/** Verbindung zu Firecrawl prüfen (Adresse aus den Einstellungen): `{results}`; 502, wenn nicht erreichbar. */
firecrawlRouter.get('/firecrawl/status', async (_req, res) => {
  const url = firecrawlUrl();
  if (!url) return res.status(400).json({ error: 'Keine Firecrawl-Adresse hinterlegt' });
  try {
    res.json(await toolsPost('/firecrawl/status', { url, key: firecrawlKey(url) }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

openAiKeyRoutes(firecrawlRouter, '/firecrawl/key', 'firecrawl', firecrawlUrl);
