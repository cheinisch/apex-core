import type { ReactNode } from 'react';

/**
 * Kleiner Syntax-Highlighter ohne Bibliothek: zerlegt Code in Tokens (Kommentar, Text, Schlüsselwort …)
 * und liefert React-Elemente mit Klassen `tk-<klasse>`. Farben stehen in app.css.
 */

type Family = 'html' | 'css' | 'js' | 'py' | 'php' | 'sh';

const FAMILY: Record<string, Family> = {
  html: 'html', htm: 'html', xml: 'html', svg: 'html',
  css: 'css', scss: 'css',
  py: 'py', python: 'py',
  php: 'php',
  sh: 'sh', bash: 'sh', shell: 'sh', yaml: 'sh', yml: 'sh',
  js: 'js', javascript: 'js', jsx: 'js', ts: 'js', typescript: 'js', tsx: 'js', json: 'js',
};

const words = (s: string) => new Set(s.split(' '));

const KEYWORDS: Partial<Record<Family, Set<string>>> = {
  js: words('const let var function return if else for while do switch case break continue class extends import export from default async await new this typeof instanceof try catch finally throw true false null undefined void yield of in'),
  php: words('function echo return if else elseif foreach for while as class public private protected static new use namespace require require_once include true false null array isset empty try catch throw const extends implements'),
  py: words('def class import from return if elif else for while in not and or is True False None with as try except finally raise lambda pass break continue async await yield global'),
  sh: words('if then else elif fi for do done while case esac function echo export local return in'),
};

interface Rule { c: string; re: RegExp }
interface Tok { c: string; s: string }

/** Regeln in Prüfreihenfolge: Kommentare und Strings zuerst, damit ihr Inhalt nicht zerlegt wird. */
function rules(fam: Family): Rule[] {
  const r: Rule[] = [];
  if (fam === 'html') r.push({ c: 'com', re: /<!--[\s\S]*?(?:-->|$)/ });
  if (fam === 'js' || fam === 'php' || fam === 'css') r.push({ c: 'com', re: /\/\*[\s\S]*?(?:\*\/|$)/ });
  if (fam === 'js' || fam === 'php') r.push({ c: 'com', re: /\/\/[^\n]*/ });
  if (fam === 'py' || fam === 'sh' || fam === 'php') r.push({ c: 'com', re: /#[^\n]*/ });
  r.push({ c: 'str', re: /"(?:\\[\s\S]|[^"\\\n])*"?/ }, { c: 'str', re: /'(?:\\[\s\S]|[^'\\\n])*'?/ });
  if (fam === 'js') r.push({ c: 'str', re: /`(?:\\[\s\S]|[^`\\])*`?/ });
  if (fam === 'html') r.push({ c: 'kw', re: /<![Dd][Oo][Cc][Tt][Yy][Pp][Ee][^>]*>/ }, { c: 'tag', re: /<\/?[A-Za-z][\w:-]*/ });
  if (fam === 'php' || fam === 'sh') r.push({ c: 'var', re: /\$\{?[A-Za-z_]\w*/ });
  if (fam === 'css') r.push({ c: 'kw', re: /@[A-Za-z-]+/ }, { c: 'num', re: /#[0-9a-fA-F]{3,8}(?![\w-])/ });
  r.push({ c: 'num', re: /(?<![\w.#-])\d+(?:\.\d+)?(?:px|rem|em|vh|vw|ms|%|s)?(?!\w)/ });
  r.push({ c: 'word', re: fam === 'css' ? /[A-Za-z_][\w-]*/ : /[A-Za-z_]\w*/ });
  return r;
}

function tokenize(code: string, lang: string): Tok[] {
  const fam = FAMILY[lang.toLowerCase()] ?? 'js';
  const rs = rules(fam);
  const re = new RegExp(rs.map((r) => `(${r.re.source})`).join('|'), 'g');
  const kw = KEYWORDS[fam] ?? new Set<string>();
  const out: Tok[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const k = m.findIndex((g, i) => i > 0 && g !== undefined);
    const text = m[0];
    let c = rs[k - 1].c;
    if (c === 'word') {
      const after = code.slice(m.index + text.length, m.index + text.length + 20);
      if (kw.has(text)) c = 'kw';
      else if (fam === 'html' && /^\s*=/.test(after)) c = 'attr';
      else if (fam === 'css' && /^\s*:/.test(after)) c = 'prop';
      else if (/^\s*\(/.test(after)) c = 'fn';
      else c = '';
    }
    if (m.index > last) out.push({ c: '', s: code.slice(last, m.index) });
    out.push({ c, s: text });
    last = m.index + text.length;
  }
  if (last < code.length) out.push({ c: '', s: code.slice(last) });
  return out;
}

/** Code nach Zeilen aufgeteilt, jede Zeile als Liste von React-Knoten (für Zeilennummern). */
export function highlightLines(code: string, lang: string): ReactNode[][] {
  const lines: ReactNode[][] = [[]];
  tokenize(code, lang).forEach((t, ti) => {
    t.s.split('\n').forEach((part, pi) => {
      if (pi > 0) lines.push([]);
      if (!part) return;
      const line = lines[lines.length - 1];
      line.push(t.c ? <span key={`${ti}.${pi}`} className={`tk-${t.c}`}>{part}</span> : part);
    });
  });
  return lines;
}
