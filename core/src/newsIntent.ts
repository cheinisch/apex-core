/**
 * Erkennt Chat-Nachrichten, die eindeutig nach aktuellen Nachrichten fragen oder einen Artikel lesen lassen wollen.
 * Kleine lokale Modelle rufen `ask_news_agent` oft nicht auf; deshalb schickt `routes/chat.ts` solche Fragen direkt an
 * den News-Agenten und gibt seine Antwort unverändert aus (wie beim Supervisor „festgelegt“, siehe AGENTS.md).
 * Bewusst eng gefasst: lieber das Modell entscheiden lassen als eine Frage fälschlich abfangen.
 * Abschaltbar mit `settings.newsShortcut = false`.
 */

/** „Nachricht an …“, „schreib/sende/schick eine Nachricht“: Nachrichten im Sinne von Mitteilungen, nicht News. */
const MESSAGING = /\bnachrichten?\s+(an|für|von)\b|\b(schreib|send|schick|verfass|entwirf|lösch|lies|les|beantworte)\w*\s+(\w+\s+){0,2}nachricht/i;

const NEWS_WORD = /\b(nachrichten|news|schlagzeilen|neuigkeiten|nachrichtenlage)\b/i;
const NEWS_ASK = /\b(was|gibt|zeig|nenn|fass|überblick|neu|neues|neueste|heute|stunde|aktuell\w*|lage|top)\b/i;
const TIME_WORD = /\b(letzte\w*|heute|gerade|aktuell\w*|stunde|welt|tag\w*)\b/i;
const HAPPENED = /\bwas\s+(ist|gibt\s+es|gibt'?s|war|geschah)\b[^?.!]*\b(passiert|neues)\b/i;
const URL_READ = /https?:\/\/\S+/i;
const READ_WORD = /\b(artikel|lies|lesen|zusammen\w*|fass)\b/i;

export function isNewsQuestion(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 300 || MESSAGING.test(t)) return false;
  if (NEWS_WORD.test(t) && (NEWS_ASK.test(t) || t.length <= 40)) return true;
  if (HAPPENED.test(t) && TIME_WORD.test(t)) return true;
  if (URL_READ.test(t) && READ_WORD.test(t)) return true;
  return false;
}

// --- Folgefragen zu einer Nachrichtenliste ---------------------------------------------------------------------------

const FOLLOW_UP = /\b(zusammen\w*|fass\w*|lies|lesen|artikel|genauer|details?|mehr\s+dazu|alles|alle)\b/i;
const LINK = /https?:\/\/[^\s)\]>"']+/gi;
const MAX_LINKS = 8;

/** Links einer früheren Antwort, ohne Doppelte und ohne Satzzeichen am Ende (höchstens 8). */
export function linksOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.match(LINK) ?? []) {
    const url = m.replace(/[.,;:!?*_]+$/, '');
    if (!out.includes(url)) out.push(url);
  }
  return out.slice(0, MAX_LINKS);
}

/**
 * Folgefrage nach einer Nachrichtenliste („fasse alles zusammen“, „lies die Artikel“): Enthielt die letzte Antwort von Apex
 * mindestens drei Links, ist das eine Zusammenfassung dieser Meldungen. Liefert den Auftrag für den News-Agenten
 * oder `null`, wenn es keine solche Folgefrage ist. Wer selbst einen Link mitschickt, wird von `isNewsQuestion` bedient.
 */
export function newsFollowUp(text: string, previousReply: string | undefined): string | null {
  const t = text.trim();
  if (!t || t.length > 120 || !previousReply || MESSAGING.test(t) || URL_READ.test(t)) return null;
  if (!FOLLOW_UP.test(t)) return null;
  const links = linksOf(previousReply);
  if (links.length < 3) return null;
  return (
    `Fasse diese Meldungen zusammen. Öffne alle Links in einem einzigen Aufruf mit read_articles und schreibe zu jeder Meldung ` +
    `zwei bis drei Sätze:\n${links.join('\n')}`
  );
}
