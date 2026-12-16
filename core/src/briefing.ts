import { randomUUID } from 'node:crypto';
import { BRIEFING_AGENTS, BRIEFING_GOAL, BRIEFING_STYLE, flowBriefingStyle, frameBriefing, runSupervisor } from './agents/supervisor.js';
import { briefingPlan } from './briefingFlow.js';
import { weatherBlock } from './cards.js';
import { deliver, type Channel } from './comm.js';
import { db } from './db.js';
import type { TaskFlow } from './types.js';

/*
 * Morgen-Briefing, ausgelöst von einer Aufgabe mit `action: briefing` (siehe scheduler.ts).
 * Alle Läufe schreiben Text und Wetterkarte in denselben Chat; gemeldet wird über die Sende-Bausteine des Ablaufs, sonst an Web und App.
 */

/** Feste Id des gemeinsamen Briefing-Chats. */
export const BRIEFING_CHAT_ID = 'briefing';

/** Legt den Briefing-Chat an, falls er fehlt (auch nach dem Löschen), und rückt ihn in der Chatliste nach oben. */
function openBriefingChat(at: string): void {
  // Ein vom Nutzer geänderter Titel bleibt erhalten.
  db.prepare(
    "INSERT INTO conversations (id, title, created_at) VALUES (?, 'Morgen-Briefing', ?) ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at",
  ).run(BRIEFING_CHAT_ID, at);
}

/** Holt die früheren Einzel-Chats (erkennbar an ihrer Briefing-Meldung) samt Rückfragen in den gemeinsamen Chat. */
const mergeOldChats = db.transaction(() => {
  const old = db
    .prepare(
      `SELECT c.id, c.created_at FROM conversations c
       WHERE c.id <> ? AND c.id IN (SELECT conversation_id FROM notifications WHERE kind = 'briefing' AND conversation_id IS NOT NULL)
       ORDER BY c.created_at`,
    )
    .all(BRIEFING_CHAT_ID) as { id: string; created_at: string }[];
  if (!old.length) return;
  openBriefingChat(old[old.length - 1].created_at);
  for (const { id } of old) {
    for (const table of ['messages', 'notifications', 'scheduled_messages']) {
      db.prepare(`UPDATE ${table} SET conversation_id = ? WHERE conversation_id = ?`).run(BRIEFING_CHAT_ID, id);
    }
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }
});
mergeOldChats();

/** Schreibt die Antwort in den Briefing-Chat und meldet sie. */
async function publish(name: string, text: string, chat: string, ok: boolean, channels: Channel[]): Promise<void> {
  const at = new Date().toISOString();
  openBriefingChat(at);
  db.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(randomUUID(), BRIEFING_CHAT_ID, chat, at);
  await deliver({
    title: ok ? name : `${name} fehlgeschlagen`,
    text: text.slice(0, 3500),
    kind: 'briefing',
    channels,
    exact: true,
    conversationId: BRIEFING_CHAT_ID,
  });
}

/** Erstellt das Briefing; `name` ist der Titel der Aufgabe und damit der Meldung. */
export async function runBriefing(name: string, flow?: TaskFlow): Promise<void> {
  const plan = briefingPlan(flow);
  const channels: Channel[] = plan?.channels.length ? plan.channels : ['web', 'app'];
  try {
    if (plan && !plan.jobs.length) throw new Error('Mit „Briefing schreiben“ ist kein Baustein „Agent fragen“ verbunden');
    const result = await runSupervisor(
      BRIEFING_GOAL,
      plan ? { jobs: plan.jobs, style: flowBriefingStyle(plan.jobs.map((j) => j.agent), plan.wish) } : { agents: BRIEFING_AGENTS, style: BRIEFING_STYLE },
    );
    if (!result.answer.trim()) throw new Error('Das Modell hat nichts geantwortet');
    const text = frameBriefing(result.answer);
    const places = new Map((result.cards?.weather ?? []).map((c) => [c.place, c]));
    await publish(name, text, [text, ...[...places.values()].map(weatherBlock)].join('\n\n'), true, channels);
  } catch (e) {
    const reason = `Das Briefing konnte nicht erstellt werden: ${(e as Error).message.slice(0, 300)}`;
    await publish(name, reason, reason, false, channels);
  }
}
