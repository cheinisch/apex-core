import { Router } from 'express';
import { runPriceAgent } from '../agents/price.js';
import {
  DEFAULT_INTERVAL_MINUTES,
  cleanInterval,
  cleanName,
  cleanPrice,
  cleanUrl,
  deleteItem,
  getItem,
  history,
  isSafeId,
  listItems,
  updateItem,
  type ItemPatch,
} from '../priceStore.js';
import { checkItem, fetchOffer, startWatching } from '../priceWatch.js';
import { searchParams } from '../search.js';
import { toolsPostLong } from '../tools.js';

export const pricesRouter = Router();

/** Liste der beobachteten Artikel mit aktuellem, niedrigstem und höchstem Preis. */
pricesRouter.get('/prices', (_req, res) => res.json(listItems()));

/** Angebote suchen (Websuche + Preis je Trefferseite), ohne Modell und ohne zu speichern: `?q=`. Muss vor `/prices/:id` stehen. */
pricesRouter.get('/prices/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return res.status(400).json({ error: 'Suchbegriff fehlt' });
  try {
    res.json(await toolsPostLong('/price/search', { query: q.slice(0, 200), ...searchParams() }, 5 * 60 * 1000));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});

/** Artikel mit Verlauf (`?limit=`, Standard 200, höchstens 1000; älteste zuerst). */
pricesRouter.get('/prices/:id', (req, res) => {
  const item = isSafeId(req.params.id) ? getItem(req.params.id) : null;
  if (!item) return res.status(404).json({ error: 'Artikel nicht gefunden' });
  res.json({ ...item, history: history(item.id, Number(req.query.limit) || 200) });
});

/**
 * Artikel direkt beobachten, ohne Modell: `{url, name?, targetPrice?, intervalHours?}`. Liest den Preis sofort und legt
 * den Artikel mit erstem Verlaufspunkt an. 400 bei ungültigen Feldern, 409 bei Duplikat, 502 ohne auswertbaren Preis.
 */
pricesRouter.post('/prices', async (req, res) => {
  const url = cleanUrl(req.body?.url);
  if (!url) return res.status(400).json({ error: 'Adresse fehlt oder ist ungültig (http/https)' });
  const hasTarget = req.body?.targetPrice !== undefined && req.body?.targetPrice !== null && req.body?.targetPrice !== '';
  const target = hasTarget ? cleanPrice(req.body.targetPrice) : null;
  if (hasTarget && target === null) return res.status(400).json({ error: 'Zielpreis muss größer als 0 sein' });
  const hours = req.body?.intervalHours;
  if (hours !== undefined && (typeof hours !== 'number' || !(hours > 0))) return res.status(400).json({ error: 'intervalHours muss eine positive Zahl sein' });
  let offer;
  try {
    offer = await fetchOffer(url);
  } catch (e) {
    return res.status(502).json({ error: (e as Error).message });
  }
  try {
    const { item } = await startWatching({
      url,
      name: cleanName(req.body?.name),
      currency: offer.currency,
      targetPrice: target,
      intervalMinutes: hours === undefined ? DEFAULT_INTERVAL_MINUTES : cleanInterval(hours * 60),
      offer,
    });
    res.status(201).json(item);
  } catch (e) {
    const msg = (e as Error).message;
    res.status(msg.includes('schon beobachtet') ? 409 : 400).json({ error: msg });
  }
});

/** `{name?, targetPrice? (Zahl oder null), intervalHours?, active?}` → Artikel. */
pricesRouter.patch('/prices/:id', (req, res) => {
  const item = isSafeId(req.params.id) ? getItem(req.params.id) : null;
  if (!item) return res.status(404).json({ error: 'Artikel nicht gefunden' });
  const b = req.body ?? {};
  const patch: ItemPatch = {};
  if (b.name !== undefined) {
    const name = cleanName(b.name);
    if (!name) return res.status(400).json({ error: 'Name ungültig' });
    patch.name = name;
  }
  if (b.targetPrice !== undefined) {
    if (b.targetPrice === null) patch.targetPrice = null;
    else {
      const t = cleanPrice(b.targetPrice);
      if (t === null) return res.status(400).json({ error: 'Zielpreis muss größer als 0 sein' });
      patch.targetPrice = t;
    }
  }
  if (b.intervalHours !== undefined) {
    if (typeof b.intervalHours !== 'number' || !(b.intervalHours > 0)) return res.status(400).json({ error: 'intervalHours muss eine positive Zahl sein' });
    patch.intervalMinutes = cleanInterval(b.intervalHours * 60);
  }
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') return res.status(400).json({ error: 'active muss true oder false sein' });
    patch.active = b.active;
  }
  res.json(updateItem(item.id, patch));
});

/** Artikel jetzt prüfen → `{item, price, previousPrice, events}`; 502, wenn der Preis nicht gelesen werden konnte. */
pricesRouter.post('/prices/:id/check', async (req, res) => {
  const item = isSafeId(req.params.id) ? getItem(req.params.id) : null;
  if (!item) return res.status(404).json({ error: 'Artikel nicht gefunden' });
  const r = await checkItem(item);
  if (!r.ok) return res.status(502).json({ error: r.error, item: r.item });
  res.json({ item: r.item, price: r.price, previousPrice: r.previousPrice, events: r.events });
});

/** Artikel samt Verlauf löschen (nur hier, nie durch den Agenten). */
pricesRouter.delete('/prices/:id', (req, res) => {
  if (!isSafeId(req.params.id) || !deleteItem(req.params.id)) return res.status(404).json({ error: 'Artikel nicht gefunden' });
  res.status(204).end();
});

/** Preis-Agent: `{question}` → `{answer, model, actions}` (`actions`: vorgeschlagen vom Agenten, ausgeführt vom Core). */
pricesRouter.post('/agents/price', async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (question.length < 2) return res.status(400).json({ error: 'Frage fehlt' });
  try {
    res.json(await runPriceAgent(question.slice(0, 2000)));
  } catch (e) {
    res.status(502).json({ error: (e as Error).message });
  }
});
