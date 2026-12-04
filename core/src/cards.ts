import type { StockCardItem, WeatherCardData } from './types.js';

/* Karten im Chat stehen als Codeblock mit JSON in der Antwort; das Dashboard und die App zeichnen sie. */

export function stockBlock(items: StockCardItem[]): string {
  const seen = new Set<string>();
  const unique = items.filter((i) => !seen.has(i.symbol) && seen.add(i.symbol)).slice(0, 3);
  return '```stock\n' + JSON.stringify({ items: unique }).replace(/`/g, '') + '\n```';
}

export function weatherBlock(card: WeatherCardData): string {
  return '```weather\n' + JSON.stringify(card).replace(/`/g, '') + '\n```';
}
