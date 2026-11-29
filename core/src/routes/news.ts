import { Router } from 'express';
import { toolsPost } from '../tools.js';
import { activeFeeds, cleanName, cleanUrl, createFeed, deleteFeed, findByUrl, getFeed, isSafeId, listFeeds, updateFeed, type FeedPatch } from '../newsStore.js';

export const newsRouter = Router();

interface FeedCheck {
  title: string;
  items: number;
}

/** Prüft eine Feed-Adresse im Tools-Dienst (öffentliches Ziel, gültiges RSS/Atom, mindestens eine Meldung). */
const checkFeed = (url: string) => toolsPost<FeedCheck>('/news/check', { url });

/** Alle eingerichteten Feeds (auch ausgeschaltete). */
newsRouter.get('/news/feeds', (_req, res) => res.json(listFeeds()));

/**
 * Feed hinzufügen: `{url, name?}` → `NewsFeed`, 201. Die Adresse wird vorher geprüft; ohne Namen gilt der Titel des Feeds.
 * 400 bei ungültiger Adresse, 409 bei Duplikat, 502 wenn die Adresse kein lesbarer Feed ist.
 */
newsRouter.post('/news/feeds', async (req, res) => {
  const url = cleanUrl(req.body?.url);
  if (!url) return res.status(400).json({ error: 'Adresse fehlt oder ist ungültig (http/https)' });
  if (findByUrl(url)) return res.status(409).json({ error: 'Dieser Feed ist schon eingerichtet' });
  let check: FeedCheck;
  try {
    check = await checkFeed(url);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
  try {
    res.status(201).json(createFeed({ url, name: cleanName(req.body?.name) ?? cleanName(check.title) ?? url }));
  } catch (e) {
    const msg = (e as Error).message;
    res.status(msg.includes('schon') ? 409 : 400).json({ error: msg });
  }
});

/** Feed ändern: `{name?, url?, active?}` → `NewsFeed`. Eine neue Adresse wird wie beim Hinzufügen geprüft. */
newsRouter.patch('/news/feeds/:id', async (req, res) => {
  const feed = isSafeId(req.params.id) ? getFeed(req.params.id) : null;
  if (!feed) return res.status(404).json({ error: 'Feed nicht gefunden' });
  const b = req.body ?? {};
  const patch: FeedPatch = {};
  if (b.name !== undefined) {
    const name = cleanName(b.name);
    if (!name) return res.status(400).json({ error: 'Name ungültig' });
    patch.name = name;
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return res.status(400).json({ error: 'active muss true oder false sein' });
    patch.active = b.active;
  }
  if (b.url !== undefined) {
    const url = cleanUrl(b.url);
    if (!url) return res.status(400).json({ error: 'Adresse ungültig (http/https)' });
    if (url !== feed.url) {
      if (findByUrl(url)) return res.status(409).json({ error: 'Dieser Feed ist schon eingerichtet' });
      try {
        await checkFeed(url);
      } catch (e) {
        return res.status(502).json({ error: (e as Error).message });
      }
      patch.url = url;
    }
  }
  try {
    res.json(updateFeed(feed.id, patch));
  } catch (e) {
    res.status(409).json({ error: (e as Error).message });
  }
});

/** Feed löschen. */
newsRouter.delete('/news/feeds/:id', (req, res) => {
  if (!isSafeId(req.params.id) || !deleteFeed(req.params.id)) return res.status(404).json({ error: 'Feed nicht gefunden' });
  res.status(204).end();
});

/** Aktuelle Meldungen der aktiven Feeds ohne Modell: `?query=&limit=` (Standard 8, höchstens 20) → `{items}`. */
newsRouter.get('/news', async (req, res) => {
  const feeds = activeFeeds();
  if (!feeds.length) return res.json({ items: [] });
  const query = typeof req.query.query === 'string' ? req.query.query.trim().slice(0, 100) : '';
  const limit = Math.min(20, Math.max(1, Math.round(Number(req.query.limit)) || 8));
  try {
    res.json(await toolsPost('/news', { feeds, query, limit }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/**
 * Artikel komplett öffnen, ohne Modell: `?url=` → `{url, title, byline, published, text, truncated, source}`.
 * Der Tools-Dienst ruft nur öffentliche Ziele ab. 400 ohne gültige Adresse, 502 wenn der Artikel nicht lesbar ist.
 */
newsRouter.get('/news/article', async (req, res) => {
  const url = cleanUrl(req.query.url);
  if (!url) return res.status(400).json({ error: 'Adresse fehlt oder ist ungültig (http/https)' });
  try {
    res.json(await toolsPost('/news/article', { url, feeds: activeFeeds() }));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
