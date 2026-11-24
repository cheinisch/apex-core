import { deliver } from './comm.js';
import {
  MAX_ITEMS,
  createItem,
  dueItems,
  getItem,
  getItemByUrl,
  listItems,
  recordCheck,
  recordFailure,
  type Offer,
  type PriceEvent,
  type PriceItem,
} from './priceStore.js';
import { TOOLS_URL } from './toolsProxy.js';

/**
 * Preise beobachten: Preis über den Tools-Dienst lesen (`GET /price?url=`), Verlauf schreiben und Ereignisse melden.
 * Der Tools-Dienst speichert nichts, der Verlauf liegt hier im Core.
 */

/** Liest den aktuellen Preis einer Produktseite. Wirft mit dem Grund aus dem Tools-Dienst, z. B. „Kein strukturierter Preis …“. */
export async function fetchOffer(url: string): Promise<Offer> {
  let r: Response;
  try {
    r = await fetch(`${TOOLS_URL}/price?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new Error(`Werkzeugdienst nicht erreichbar: ${(e as Error).message}`);
  }
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { detail?: unknown } | null;
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Werkzeugdienst antwortet mit ${r.status}`);
  }
  return (await r.json()) as Offer;
}

const money = (n: number, currency: string): string => {
  try {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
};

/**
 * Meldet Ereignisse über die Kommunikation. Zielpreis erreicht: normale Meldung (auch Telegram). Preisfall: nur die
 * Web-Liste (`low`), und erst ab 1 %, damit Centbeträge nicht jede Prüfung füllen.
 */
export async function announce(item: PriceItem, price: number, currency: string, events: PriceEvent[]): Promise<void> {
  for (const e of events) {
    try {
      if (e.kind === 'target') {
        await deliver({
          title: `Zielpreis erreicht: ${item.name}`.slice(0, 80),
          text: `${item.name} kostet ${money(price, currency)}${item.shop ? ` bei ${item.shop}` : ''} (Ziel ${money(item.targetPrice ?? price, currency)}).\n${item.url}`,
          priority: 'normal',
          kind: 'price',
        });
      } else if (e.oldPrice !== null && (e.oldPrice - price) / e.oldPrice >= 0.01) {
        await deliver({
          title: `Preis gefallen: ${item.name}`.slice(0, 80),
          text: `${item.name}: ${money(e.oldPrice, currency)} → ${money(price, currency)}${item.shop ? ` bei ${item.shop}` : ''}.\n${item.url}`,
          priority: 'low',
          kind: 'price',
        });
      }
    } catch (err) {
      console.warn(`Preismeldung fehlgeschlagen: ${(err as Error).message}`);
    }
  }
}

export interface CheckResult {
  ok: boolean;
  item: PriceItem;
  price?: number;
  previousPrice?: number | null;
  events: PriceEvent[];
  error?: string;
}

/** Prüft einen Artikel jetzt: Preis lesen, Verlaufspunkt schreiben, Ereignisse melden. */
export async function checkItem(item: PriceItem): Promise<CheckResult> {
  let offer: Offer;
  try {
    offer = await fetchOffer(item.url);
  } catch (e) {
    const error = (e as Error).message;
    recordFailure(item.id, error);
    return { ok: false, item: getItem(item.id) ?? item, events: [], error };
  }
  const events = recordCheck(item, offer);
  await announce(item, offer.price, offer.currency, events);
  return { ok: true, item: getItem(item.id) ?? item, price: offer.price, previousPrice: item.lastPrice, events };
}

export interface WatchInput {
  url: string;
  name?: string | null;
  shop?: string | null;
  currency: string;
  targetPrice: number | null;
  intervalMinutes: number;
  offer: Offer;
}

/** Nimmt einen Artikel in die Beobachtung auf und schreibt den ersten Verlaufspunkt. Wirft bei Duplikat oder voller Liste. */
export async function startWatching(input: WatchInput): Promise<{ item: PriceItem; events: PriceEvent[] }> {
  if (getItemByUrl(input.url)) throw new Error('Dieser Artikel wird schon beobachtet');
  if (listItems().length >= MAX_ITEMS) throw new Error(`Höchstens ${MAX_ITEMS} beobachtete Artikel`);
  const item = createItem({
    name: (input.name || input.offer.name || input.offer.shop || input.url).slice(0, 200),
    url: input.url,
    shop: input.offer.shop ?? input.shop ?? null,
    currency: input.offer.currency || input.currency,
    targetPrice: input.targetPrice,
    intervalMinutes: input.intervalMinutes,
  });
  const events = recordCheck(item, input.offer);
  await announce(item, input.offer.price, input.offer.currency, events);
  return { item: getItem(item.id) as PriceItem, events };
}

/** Prüft alle fälligen Artikel nacheinander (mit Pause zwischen den Shops). Gibt die Zahl der Prüfungen zurück. */
export async function runDuePrices(now = Date.now()): Promise<number> {
  const due = dueItems(now);
  for (let i = 0; i < due.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1000));
    const res = await checkItem(due[i]);
    if (!res.ok) console.warn(`Preisprüfung „${due[i].name}“ fehlgeschlagen: ${res.error}`);
  }
  return due.length;
}
