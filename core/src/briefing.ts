import { randomUUID } from 'node:crypto';
import { BRIEFING_AGENTS, BRIEFING_GOAL, BRIEFING_STYLE, flowBriefingStyle, frameBriefing, runSupervisor } from './agents/supervisor.js';
import { briefingPlan } from './briefingFlow.js';
import { weatherBlock } from './cards.js';
import { deliver, type Channel } from './comm.js';
import { db } from './db.js';
import { appTimezone } from './timezone.js';
import type { TaskFlow } from './types.js';

/*
 * Morgen-Briefing, ausgelöst von einer Aufgabe mit `action: briefing` (siehe scheduler.ts).
 * Jeder Lauf bekommt einen eigenen Chat mit Text und Wetterkarte; gemeldet wird über die Sende-Bausteine des Ablaufs, sonst an Web und App.
 */

/** Legt den Chat des Tages an, schreibt die Antwort hinein und meldet sie. */
async function publish(name: string, text: string, chat: string, ok: boolean, channels: Channel[]): Promise<void> {
  const day = new Intl.DateTimeFormat('de-DE', { timeZone: appTimezone(), weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date());
  const id = randomUUID();
  const at = new Date().toISOString();
  db.prepare('INSERT INTO conversations (id, title, created_at) VALUES (?, ?, ?)').run(id, `${name} ${day}`, at);
  db.prepare("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)").run(randomUUID(), id, chat, at);
  await deliver({
    title: ok ? name : `${name} fehlgeschlagen`,
    text: text.slice(0, 3500),
    kind: 'briefing',
    channels,
    exact: true,
    conversationId: id,
  });
}

/** Erstellt das Briefing; `name` ist der Titel der Aufgabe und damit von Chat und Meldung. */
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
