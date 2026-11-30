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
