import type { ReactNode } from 'react';
import { highlightLines } from './highlight';
import { parseWeatherCard, WeatherCard } from '../components/WeatherCard';
import { parseStockCard, StockCard } from '../components/StockCard';

/** Code, wie er an das Seitenpanel übergeben wird. */
export interface CodeBlockData {
  lang: string;
  code: string;
}

/** Ab dieser Zeilenzahl zeigt der Chat Code als Karte; der volle Code öffnet sich im Seitenpanel. */
export const LONG_CODE_LINES = 25;

/**
 * Kleiner Markdown-Renderer für Chat-Antworten: Überschriften, Listen, Absätze, Codeblöcke sowie
 * **fett**, *kursiv*, `Code` und Links. Baut React-Elemente statt HTML, damit fremder Text nichts ausführen kann.
 */

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|\*[^*\s][^*\n]*\*)/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (!part) return null;
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    // Fett und kursiv werden rekursiv geparst, damit `Code` darin nicht roh stehen bleibt.
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{inline(part.slice(1, -1))}</em>;
    return part;
  });
}

type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'h'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'code'; lang: string; lines: string[] };

const FENCE_OPEN = /^\s*```\s*([\w+#.-]*)\s*$/;
const FENCE_CLOSE = /^\s*```\s*$/;

function blocks(source: string): Block[] {
  const out: Block[] = [];
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    i++;

    const open = raw.match(FENCE_OPEN);
    if (open) {
      const body: string[] = [];
      while (i < lines.length && !FENCE_CLOSE.test(lines[i])) body.push(lines[i++]);
      i++; // schließende Zeile überspringen
      out.push({ kind: 'code', lang: open[1], lines: body });
      continue;
    }

    const line = raw.trimEnd();
    const heading = line.match(/^#{1,3}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const number = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const last = out[out.length - 1];

    if (!line.trim()) {
      out.push({ kind: 'p', lines: [] });
    } else if (heading) {
      out.push({ kind: 'h', text: heading[1] });
    } else if (bullet) {
      if (last?.kind === 'ul') last.items.push(bullet[1]);
      else out.push({ kind: 'ul', items: [bullet[1]] });
    } else if (number) {
      if (last?.kind === 'ol') last.items.push(number[1]);
      else out.push({ kind: 'ol', items: [number[1]] });
    } else if (last?.kind === 'p') {
      last.lines.push(line);
    } else {
      out.push({ kind: 'p', lines: [line] });
    }
  }
  return out.filter((b) => b.kind !== 'p' || b.lines.length > 0);
}

export function Markdown({ text, onOpenCode }: { text: string; onOpenCode?: (block: CodeBlockData) => void }) {
  return (
    <div className="md">
      {blocks(text).map((b, i) => {
        if (b.kind === 'code') {
          const code = b.lines.join('\n');
          if (b.lang === 'weather') {
            const card = parseWeatherCard(code);
            if (card) return <WeatherCard key={i} data={card} />;
          }
          if (b.lang === 'stock') {
            const card = parseStockCard(code);
            if (card) return <StockCard key={i} data={card} />;
          }
          if (onOpenCode && b.lines.length >= LONG_CODE_LINES) {
            return (
              <button key={i} type="button" className="code-file" onClick={() => onOpenCode({ lang: b.lang, code })}>
                <span className="code-file-icon">{'</>'}</span>
                <span className="grow">
                  <span className="code-file-name">Code · {b.lang || 'Text'}</span>
                  <span className="code-file-meta">{b.lines.length} Zeilen · zum Anzeigen klicken</span>
                </span>
              </button>
            );
          }
          return (
            <pre key={i} className="code-inline">
              {b.lang && <span className="code-lang">{b.lang}</span>}
              <code>{highlightLines(code, b.lang).map((nodes, n) => <span key={n}>{n > 0 && '\n'}{nodes}</span>)}</code>
            </pre>
          );
        }
        if (b.kind === 'h') return <div key={i} className="md-h">{inline(b.text)}</div>;
        if (b.kind === 'ul') return <ul key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>;
        if (b.kind === 'ol') return <ol key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ol>;
        return (
          <p key={i}>
            {b.lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
