import { randomUUID } from 'node:crypto';
import { db } from './db.js';

/**
 * Preis-Beobachtung: Artikel (`price_items`) und ihr Verlauf (`price_history`) in SQLite. Jede Prüfung schreibt einen
 * Verlaufspunkt. Gelesen werden die Preise im Tools-Dienst (`GET /price`); hier wird nur gespeichert und verglichen.
 */

export const NAME_MAX = 200;
export const MAX_ITEMS = 100;
export const MIN_INTERVAL_MINUTES = 15; // höflich gegenüber den Shops
export const MAX_INTERVAL_MINUTES = 7 * 24 * 60;
export const DEFAULT_INTERVAL_MINUTES = 360;

export interface PriceItem {
  id: string;
  name: string;
  url: string;
  shop: string | null;
  currency: string;
  targetPrice: number | null;
  intervalMinutes: number;
  active: boolean;
  createdAt: string;
  lastCheckedAt: string | null;
  lastPrice: number | null;
  lastError: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  dataPoints: number;
}

export interface PricePoint {
  at: string;
  price: number;
  available: boolean | null;
}

export interface Offer {
  url: string;
  shop: string | null;
  name: string | null;
  price: number;
  currency: string;
  available: boolean | null;
}

export type PriceEventKind = 'drop' | 'target';
export interface PriceEvent {
  kind: PriceEventKind;
  oldPrice: number | null;
  price: number;
}

interface Row {
  id: string;
  name: string;
  url: string;
  shop: string | null;
  currency: string;
  target_price: number | null;
  interval_minutes: number;
  active: number;
  created_at: string;
  last_checked_at: string | null;
  last_price: number | null;
  last_error: string | null;
  alerted_price: number | null;
  min_price: number | null;
  max_price: number | null;
  data_points: number;
}

const SELECT = `
  SELECT i.*,
    (SELECT MIN(price) FROM price_history h WHERE h.item_id = i.id) AS min_price,
    (SELECT MAX(price) FROM price_history h WHERE h.item_id = i.id) AS max_price,
    (SELECT COUNT(*)   FROM price_history h WHERE h.item_id = i.id) AS data_points
  FROM price_items i`;

function toItem(r: Row): PriceItem {
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    shop: r.shop,
    currency: r.currency,
    targetPrice: r.target_price,
    intervalMinutes: r.interval_minutes,
    active: r.active === 1,
    createdAt: r.created_at,
    lastCheckedAt: r.last_checked_at,
    lastPrice: r.last_price,
    lastError: r.last_error,
    minPrice: r.min_price,
    maxPrice: r.max_price,
    dataPoints: r.data_points,
  };
}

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

export function cleanPrice(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 1e9 ? n : null;
}

export function cleanInterval(minutes: unknown): number {
  const n = typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : DEFAULT_INTERVAL_MINUTES;
  return Math.round(Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, n)));
}

export function listItems(): PriceItem[] {
  return (db.prepare(`${SELECT} ORDER BY i.created_at, i.id`).all() as Row[]).map(toItem);
}

export function getItem(id: string): PriceItem | null {
  const row = db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as Row | undefined;
  return row ? toItem(row) : null;
}

export function getItemByUrl(url: string): PriceItem | null {
  const row = db.prepare(`${SELECT} WHERE i.url = ?`).get(url) as Row | undefined;
  return row ? toItem(row) : null;
}

/** Verlauf, älteste zuerst; bei `limit` die neuesten Punkte. */
export function history(id: string, limit = 200): PricePoint[] {
  const n = Math.min(1000, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare('SELECT checked_at, price, available FROM price_history WHERE item_id = ? ORDER BY checked_at DESC, id DESC LIMIT ?')
    .all(id, n) as { checked_at: string; price: number; available: number | null }[];
  return rows.reverse().map((r) => ({ at: r.checked_at, price: r.price, available: r.available === null ? null : r.available === 1 }));
}

export interface NewItem {
  name: string;
  url: string;
  shop: string | null;
  currency: string;
  targetPrice: number | null;
  intervalMinutes: number;
}

/** Legt den Artikel an. Der erste Verlaufspunkt kommt von `recordCheck`. */
export function createItem(input: NewItem): PriceItem {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO price_items (id, name, url, shop, currency, target_price, interval_minutes, created_at)
     VALUES (@id, @name, @url, @shop, @currency, @targetPrice, @intervalMinutes, @createdAt)`,
  ).run({ ...input, id, createdAt: new Date().toISOString() });
  return getItem(id) as PriceItem;
}

export interface ItemPatch {
  name?: string;
  targetPrice?: number | null;
  intervalMinutes?: number;
  active?: boolean;
}

export function updateItem(id: string, patch: ItemPatch): PriceItem | null {
  const sets: string[] = [];
  const args: Record<string, unknown> = { id };
  if (patch.name !== undefined) (sets.push('name = @name'), (args.name = patch.name));
  if (patch.targetPrice !== undefined) {
    // Neues Ziel: Meldung wieder möglich
    sets.push('target_price = @target', 'alerted_price = NULL');
    args.target = patch.targetPrice;
  }
  if (patch.intervalMinutes !== undefined) (sets.push('interval_minutes = @interval'), (args.interval = patch.intervalMinutes));
  if (patch.active !== undefined) (sets.push('active = @active'), (args.active = patch.active ? 1 : 0));
  if (sets.length) db.prepare(`UPDATE price_items SET ${sets.join(', ')} WHERE id = @id`).run(args);
  return getItem(id);
}

export function deleteItem(id: string): boolean {
  return db.prepare('DELETE FROM price_items WHERE id = ?').run(id).changes > 0;
}

/** Aktive Artikel, deren Prüfintervall abgelaufen ist (nie geprüfte zuerst). */
export function dueItems(now = Date.now()): PriceItem[] {
  return listItems()
    .filter((i) => i.active && (!i.lastCheckedAt || now - Date.parse(i.lastCheckedAt) >= i.intervalMinutes * 60_000))
    .sort((a, b) => (Date.parse(a.lastCheckedAt ?? '') || 0) - (Date.parse(b.lastCheckedAt ?? '') || 0));
}

/**
 * Schreibt eine erfolgreiche Prüfung: Verlaufspunkt, Stand am Artikel und die Ereignisse. `drop` = billiger als beim
 * letzten Mal; `target` = Zielpreis erreicht (einmal je Unterschreitung, wieder scharf, sobald der Preis darüber liegt).
 */
export function recordCheck(item: PriceItem, offer: Offer): PriceEvent[] {
  const now = new Date().toISOString();
  const events: PriceEvent[] = [];
  const prev = item.lastPrice;
  const row = db.prepare('SELECT alerted_price FROM price_items WHERE id = ?').get(item.id) as { alerted_price: number | null } | undefined;
  let alerted = row?.alerted_price ?? null;

  if (prev !== null && offer.price < prev - 1e-9) events.push({ kind: 'drop', oldPrice: prev, price: offer.price });
  if (item.targetPrice !== null) {
    if (offer.price <= item.targetPrice) {
      if (alerted === null || offer.price < alerted - 1e-9) {
        events.push({ kind: 'target', oldPrice: prev, price: offer.price });
        alerted = offer.price;
      }
    } else {
      alerted = null;
    }
  }

  db.transaction(() => {
    db.prepare('INSERT INTO price_history (item_id, checked_at, price, currency, available) VALUES (?, ?, ?, ?, ?)').run(
      item.id,
      now,
      offer.price,
      offer.currency,
      offer.available === null ? null : offer.available ? 1 : 0,
    );
    db.prepare(
      'UPDATE price_items SET last_price = ?, currency = ?, last_checked_at = ?, last_error = NULL, alerted_price = ? WHERE id = ?',
    ).run(offer.price, offer.currency, now, alerted, item.id);
  })();
  return events;
}

/** Hält einen Fehlschlag fest. Der Verlauf bleibt unberührt; der nächste Versuch kommt nach dem Intervall. */
export function recordFailure(id: string, error: string): void {
  db.prepare('UPDATE price_items SET last_checked_at = ?, last_error = ? WHERE id = ?').run(new Date().toISOString(), error.slice(0, 400), id);
}
