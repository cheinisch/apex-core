import { db } from './db.js';
import { assistantName } from './settingsStore.js';
import { deliver } from './comm.js';
import { webOpen, webViewing } from './presence.js';

/**
 * Meldung zu einer fertigen Chat-Antwort, damit sie nicht unbemerkt bleibt:
 *  - Ist ein Browser offen: Meldung in der Web-Oberfläche, aber nur, wenn dort nicht gerade genau dieses Gespräch
 *    geöffnet ist.
 *  - Ist kein Browser offen: Meldung an die App (Liste und Push). Folgt die App der Antwort gerade selbst
 *    (offener Stream), entfällt sie.
 */
export async function notifyChatReply(conversationId: string, answer: string, appWatching: boolean): Promise<void> {
  const open = webOpen();
  if (open ? webViewing(conversationId) : appWatching) return;

  const row = db.prepare('SELECT title FROM conversations WHERE id = ?').get(conversationId) as { title: string } | undefined;
  const topic = row?.title?.trim();
  const title = topic ? `${assistantName()}: ${topic}` : assistantName();
  // Codeblöcke (auch Wetter- und Aktienkarten) gehören nicht in eine Kurzmeldung.
  const text = answer.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Neue Antwort';
  await deliver({ title, text, channels: [open ? 'web' : 'app'], kind: 'chat', conversationId });
}
