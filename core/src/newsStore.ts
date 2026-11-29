import { randomUUID } from 'node:crypto';
import { db } from './db.js';

/**
 * Nachrichten-Feeds (RSS/Atom) für den News-Agenten: eine Zeile je Feed in `news_feeds`, gepflegt unter
 * Einstellungen → Nachrichten. Gelesen werden die Feeds im Tools-Dienst (`tools/app/news.py`); der Core gibt die
 * aktiven Feeds pro Anfrage mit (`news_feeds`), dort wird nichts gespeichert.
 *
 * Beim allerersten Start werden zwei Vorgaben angelegt (einmalig, danach ist die Liste ganz die des Nutzers; wer
 * alles löscht, hat keine Feeds mehr).
 */

export const NAME_MAX = 200;
export const MAX_FEEDS = 50;

export interface NewsFeed {
  id: string;
  name: string;
  url: string;
  active: boolean;
  createdAt: string;
}

interface Row {
  id: string;
  name: string;
  url: string;
  active: number;
  created_at: string;
}

const toFeed = (r: Row): NewsFeed => ({ id: r.id, name: r.name, url: r.url, active: r.active === 1, createdAt: r.created_at });

export const isSafeId = (id: string): boolean => /^[A-Za-z0-9-]{1,64}$/.test(id);

export function cleanName(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, NAME_MAX) : null;
}

/** Nur http(s), ohne Fragment. `null`, wenn keine brauchbare Adresse. */
export function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString().slice(0, 2000);
  } catch {
    return null;
  }
}

export function listFeeds(): NewsFeed[] {
  return (db.prepare('SELECT * FROM news_feeds ORDER BY name COLLATE NOCASE, created_at').all() as Row[]).map(toFeed);
}

export function getFeed(id: string): NewsFeed | null {
  const r = db.prepare('SELECT * FROM news_feeds WHERE id = ?').get(id) as Row | undefined;
  return r ? toFeed(r) : null;
}

export function findByUrl(url: string): NewsFeed | null {
  const r = db.prepare('SELECT * FROM news_feeds WHERE url = ?').get(url) as Row | undefined;
  return r ? toFeed(r) : null;
}

/** Aktive Feeds in der Form, die der Tools-Dienst erwartet. */
export function activeFeeds(): { name: string; url: string }[] {
  return listFeeds()
    .filter((f) => f.active)
    .map(({ name, url }) => ({ name, url }));
}

export function createFeed(input: { name: string; url: string }): NewsFeed {
  if (listFeeds().length >= MAX_FEEDS) throw new Error(`Höchstens ${MAX_FEEDS} Feeds`);
  if (findByUrl(input.url)) throw new Error('Dieser Feed ist schon eingerichtet');
  const id = randomUUID();
  db.prepare('INSERT INTO news_feeds (id, name, url, created_at) VALUES (@id, @name, @url, @createdAt)').run({
    ...input,
    id,
    createdAt: new Date().toISOString(),
  });
  return getFeed(id) as NewsFeed;
}

export interface FeedPatch {
  name?: string;
  url?: string;
  active?: boolean;
}

export function updateFeed(id: string, patch: FeedPatch): NewsFeed | null {
  const cur = getFeed(id);
  if (!cur) return null;
  if (patch.url !== undefined && patch.url !== cur.url && findByUrl(patch.url)) throw new Error('Dieser Feed ist schon eingerichtet');
  db.prepare('UPDATE news_feeds SET name = @name, url = @url, active = @active WHERE id = @id').run({
    id,
    name: patch.name ?? cur.name,
    url: patch.url ?? cur.url,
    active: (patch.active ?? cur.active) ? 1 : 0,
  });
  return getFeed(id);
}

export function deleteFeed(id: string): boolean {
  return db.prepare('DELETE FROM news_feeds WHERE id = ?').run(id).changes > 0;
}

/** Legt beim allerersten Start die Vorgaben an; merkt sich das in `settings` (id `newsSeeded`), damit gelöschte nicht wiederkehren. */
export function seedDefaultFeeds(): void {
  if (db.prepare("SELECT 1 FROM settings WHERE id = 'newsSeeded'").get()) return;
  if (listFeeds().length === 0) {
    for (const f of [
      { name: 'Tagesschau', url: 'https://www.tagesschau.de/infoservices/alle-meldungen-100~rss2.xml' },
      { name: 'heise online', url: 'https://www.heise.de/rss/heise-atom.xml' },
    ]) {
      createFeed(f);
    }
  }
  db.prepare("INSERT INTO settings (id, data, updated_at) VALUES ('newsSeeded', '{}', ?)").run(new Date().toISOString());
}
