import { beginRun } from '../agentStatus.js';
import { cleanInterval, cleanName, cleanPrice, cleanUrl, getItem, history, listItems, updateItem } from '../priceStore.js';
import { startWatching } from '../priceWatch.js';
import { toolsPostLong, vaneModels, vaneUrl } from '../tools.js';
import type { ToolDef } from '../ollama.js';
import { baseBody } from './specialists.js';

/**
 * Preis-Agent. Läuft im Tools-Dienst (`tools/app/price_agent.py`): sucht Preise im Web (Vane) und liest sie von den
 * Produktseiten. Die beobachteten Artikel liegen im Core; er gibt pro Anfrage eine Momentaufnahme mit (Artikel samt
 * den letzten Verlaufspunkten). Der Agent liest nur und liefert Änderungen als Vorschläge (`actions`) zurück. Der Core
 * prüft sie und führt sie aus. Gelöscht wird nichts, pausieren geht.
 */

const MAX_ACTIONS = 5;
const SNAPSHOT_HISTORY = 30;

function snapshot() {
  return listItems().map((i) => ({
    ...i,
    history: history(i.id, SNAPSHOT_HISTORY).map((p) => ({ at: p.at, price: p.price })),
  }));
}

interface Proposed {
  type?: string;
  itemId?: string;
  url?: string;
  name?: string;
  shop?: string;
  currency?: string;
  price?: number;
  available?: boolean | null;
  method?: string;
  targetPrice?: number | null;
  intervalMinutes?: number;
  active?: boolean;
}

export interface PriceAction {
  type: 'watch' | 'update';
  ok: boolean;
  detail: string;
}

async function execute(proposed: Proposed[]): Promise<PriceAction[]> {
  const results: PriceAction[] = [];
  for (const a of proposed.slice(0, MAX_ACTIONS)) {
    const type = a.type === 'update' ? 'update' : 'watch';
    try {
      if (a.type === 'watch') {
        const url = cleanUrl(a.url);
        const price = cleanPrice(a.price);
        if (!url) throw new Error('Adresse ungültig');
        if (price === null) throw new Error('Preis ungültig');
        const { item, events } = await startWatching({
          url,
          name: cleanName(a.name),
          shop: typeof a.shop === 'string' ? a.shop.slice(0, 200) : null,
          currency: typeof a.currency === 'string' && a.currency ? a.currency.slice(0, 8) : 'EUR',
          targetPrice: cleanPrice(a.targetPrice),
          intervalMinutes: cleanInterval(a.intervalMinutes),
          offer: {
            url,
            shop: typeof a.shop === 'string' ? a.shop : null,
            name: cleanName(a.name),
            price,
            currency: typeof a.currency === 'string' && a.currency ? a.currency.slice(0, 8) : 'EUR',
            available: typeof a.available === 'boolean' ? a.available : null,
          },
        });
        const goal = item.targetPrice !== null ? `, Ziel ${item.targetPrice}` : '';
        results.push({ type, ok: true, detail: `„${item.name}“ wird beobachtet (aktuell ${price} ${item.currency}${goal}, alle ${item.intervalMinutes} min)${events.some((e) => e.kind === 'target') ? ' – Zielpreis schon erreicht' : ''}` });
      } else if (a.type === 'update') {
        const item = typeof a.itemId === 'string' ? getItem(a.itemId) : null;
        if (!item) throw new Error('Artikel nicht gefunden');
        const patch: Parameters<typeof updateItem>[1] = {};
        if (a.targetPrice !== undefined && a.targetPrice !== null) {
          const target = cleanPrice(a.targetPrice);
          if (target === null) throw new Error('Zielpreis ungültig');
          patch.targetPrice = target;
        }
        if (a.intervalMinutes !== undefined) patch.intervalMinutes = cleanInterval(a.intervalMinutes);
        if (typeof a.active === 'boolean') patch.active = a.active;
        updateItem(item.id, patch);
        results.push({ type, ok: true, detail: `„${item.name}“ geändert` });
      } else {
        throw new Error('unbekannte Aktion');
      }
    } catch (e) {
      results.push({ type, ok: false, detail: (e as Error).message });
    }
  }
  return results;
}

export interface PriceResult {
  answer: string;
  model: string;
  actions: PriceAction[];
}

export async function runPriceAgent(question: string): Promise<PriceResult> {
  const done = beginRun('price', question);
  try {
    const out = await toolsPostLong<{ answer: string; model: string; actions?: Proposed[] }>(
      '/agents/price',
      { ...baseBody('price', question), items: snapshot(), vane_url: vaneUrl(), ...vaneModels() },
      10 * 60 * 1000,
    );
    const actions = await execute(Array.isArray(out.actions) ? out.actions : []);
    done();
    return { answer: out.answer, model: out.model, actions };
  } catch (e) {
    done((e as Error).message);
    throw e;
  }
}

/** Chat-Werkzeug: das Chat-Modell fragt den Preis-Agenten. */
export const PRICE_TOOL: ToolDef = {
  type: 'function',
  function: {
    name: 'ask_price_agent',
    description:
      'Preis-Agent: sucht Preise und Angebote für ein Produkt im Web, zeigt beobachtete Artikel samt Preisverlauf und nimmt auf Wunsch einen Artikel in die Beobachtung auf ' +
      '(mit Zielpreis). Nur aufrufen, wenn der Nutzer nach Preisen fragt oder einen Artikel beobachten will.',
    parameters: {
      type: 'object',
      properties: { question: { type: 'string', description: 'Frage oder Auftrag zu Preisen, möglichst genau (Produkt, Zielpreis)' } },
      required: ['question'],
    },
  },
};

export async function runPriceTool(name: string, args: Record<string, unknown>): Promise<string | undefined> {
  if (name !== 'ask_price_agent') return undefined;
  const question = String(args.question ?? '').trim();
  if (!question) return JSON.stringify({ error: 'keine Frage angegeben' });
  try {
    return JSON.stringify(await runPriceAgent(question));
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
