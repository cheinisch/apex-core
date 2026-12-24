import { appTimezone } from '../timezone.js';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { BRIEFING_CHAT_ID } from '../briefing.js';
import { assistantName, readSettings } from '../settingsStore.js';
import {
  capabilities,
  chatStream,
  ollamaUrl,
  suggestTitle,
  type ChatMessage,
  type Effort,
  type ToolCall,
} from '../ollama.js';
import { runTool, TOOLS, weatherTool, writeCode } from '../tools.js';
import type { Memory, StockCardItem, WeatherCardData } from '../types.js';
import { SPECIALIST_TOOLS, runSpecialistAgent, runSpecialistTool, type Origin } from '../agents/specialists.js';
import { isNewsQuestion, newsFollowUp } from '../newsIntent.js';
import { beginRun } from '../agentStatus.js';
import { SUPERVISOR_TOOL, runSupervisorTool } from '../agents/supervisor.js';
import { OPS_TOOL, runOpsTool } from '../agents/ops.js';
import { PRICE_TOOL, runPriceTool } from '../agents/price.js';
import { COMM_TOOL, runCommTool, type Delivered } from '../agents/comm.js';
import { stockBlock, weatherBlock } from '../cards.js';
import { saveLongCode } from '../files.js';
import { autoMemoryEnabled, reviewExchange } from '../memoryAgent.js';
import { getProject } from '../projectStore.js';
import { listMemories } from '../memoryStore.js';
import { searchMemories } from '../memory/search.js';
import { readProfile } from '../profileStore.js';
import { SCHEDULE_TASK_TOOL, SCHEDULE_TOOL, isDelayedSend, isDelayedWork, scheduleMessage } from '../scheduledMessages.js';
import { notifyChatReply } from '../chatNotify.js';

/*
 * Chat-Antworten laufen als Hintergrund-Job im Core: Der Job läuft weiter, auch wenn die Oberfläche
 * die Verbindung schließt (Seitenwechsel, zugeklappter Browser). Die Oberfläche hängt sich per
 * Server-Sent-Events an und kann jederzeit den bisherigen Stand nachholen (`snapshot`).
 */

export type Phase = 'idle' | 'sending' | 'thinking' | 'answering' | 'tools';

type JobEvent =
  | { type: 'phase'; phase: Phase }
  | { type: 'thinking'; text: string }
  | { type: 'token'; text: string }
  | { type: 'tool'; names: string }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

interface Job {
  convId: string;
  phase: Phase;
  text: string;
  /** Denk-Text der laufenden Runde; nur live gezeigt, nie gespeichert, leer sobald die Antwort beginnt. */
  thinking: string;
  controller: AbortController;
  subscribers: Set<(ev: JobEvent) => void>;
  /** Zuschauer mit Bearer-Token (App, CLI): Sie folgen der Antwort gerade selbst. */
  appWatchers: Set<(ev: JobEvent) => void>;
}

const jobs = new Map<string, Job>();

/** Phase eines laufenden Jobs (irgendeines Gesprächs) – für die Modell-Anzeige. */
export function activePhase(): Phase {
  for (const j of jobs.values()) return j.phase;
  return 'idle';
}

const emit = (job: Job, ev: JobEvent) => job.subscribers.forEach((s) => s(ev));
const setPhase = (job: Job, phase: Phase) => {
  if (job.phase === phase) return;
  job.phase = phase;
  emit(job, { type: 'phase', phase });
};

/** Hinweis für die Oberfläche (z. B. Werkzeuge nicht verfügbar) – erscheint im Stream, nicht in der Antwort. */
function notice(job: Job, message: string) {
  job.text += `${job.text ? '\n\n' : ''}ℹ ${message}`;
  emit(job, { type: 'notice', message });
}

function insertMessage(convId: string, role: 'user' | 'assistant' | 'error', content: string, model?: string) {
  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, model, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(randomUUID(), convId, role, content, model ?? null, new Date().toISOString());
}

function historyFor(convId: string): ChatMessage[] {
  const rows = db
    .prepare(
      // Die neuesten Nachrichten, in zeitlicher Reihenfolge.
      `SELECT role, content FROM (SELECT role, content, created_at FROM messages
         WHERE conversation_id = ? AND role IN ('user','assistant') ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC`,
    )
    // Der Briefing-Chat wächst täglich: Dem Modell reichen die letzten Berichte samt Rückfragen.
    .all(convId, convId === BRIEFING_CHAT_ID ? 12 : 200) as { role: 'user' | 'assistant'; content: string }[];
  return rows.map((r) => ({ role: r.role, content: r.content }));
}

/** Feste Regeln des Cores, stehen immer vor dem Systemprompt des Nutzers. */
function chatRules(toolsOn: boolean): string {
  return [
    `Du heißt ${assistantName()}.`,
    // Ohne aktuelle Zeit rät das Modell Fälligkeiten und Wochentage.
    `Jetzt ist ${new Intl.DateTimeFormat('de-DE', { timeZone: appTimezone(), dateStyle: 'full', timeStyle: 'short' }).format(new Date())} Uhr (Zeitzone ${appTimezone()}).`,
    'Antworte immer auf Deutsch.',
    toolsOn
      ? 'Rufe ein Werkzeug nur auf, wenn der Nutzer ausdrücklich danach fragt. Auf Begrüßungen und allgemeine Fragen antwortest du direkt, ohne Werkzeug; nur wenn der Nutzer ausdrücklich einen Gruß oder eine Verabschiedung verlangt, nutze get_salutation. ' +
        'Beginne die Antwort direkt mit dem Ergebnis, ohne Hinweis darauf, dass du ein Werkzeug aufgerufen hast. ' +
        'Ergebnisse aus research sind aktueller als dein eigenes Wissen und gehen immer vor; widersprich ihnen nicht. Liste keine Quellen auf, sie werden automatisch angehängt. ' +
        'Fragt der Nutzer nach einem Tagesüberblick oder Morning Briefing (mehrere Quellen auf einmal), nutze ask_supervisor, nicht mehrere Fachagenten nacheinander. ' +
        'Fragen nach Terminen, Kalender, Aufgaben oder Notizen des Nutzers beantwortest du ausschließlich mit ask_calendar_agent, nie aus dem Wissen über den Nutzer oder aus dem Gedächtnis; das gilt auch für „nächste Woche“, „heute“ oder „morgen“. Rufe ihn sofort auf, ohne vorher nachzufragen, und gib seine Antwort unverändert wieder: Titel, Wochentage, Daten und Uhrzeiten nie ändern oder umrechnen. ' +
        'Fragen nach aktuellen Nachrichten, News, Schlagzeilen oder einem Artikel daraus beantwortest du ausschließlich mit ask_news_agent, nie aus dem eigenen Wissen; rufe ihn sofort auf, ohne vorher nachzufragen, und gib seine Antwort wieder. Will der Nutzer einen Artikel lesen oder zusammengefasst haben, sag dem Agenten das ausdrücklich (er öffnet ihn dann komplett). ' +
        'Bei Warnungen zuerst die DWD-Wetterwarnungen, danach die Bevölkerungsschutz-Warnungen (bund) nennen; ist ein Teil leer, das ausdrücklich schreiben.'
      : '',
  ].filter(Boolean).join(' ');
}

/** „Wissen über mich“ für den Systemprompt; nur wenn in den Einstellungen eingeschaltet. */
function profileBlock(): string {
  if (readSettings().useProfile === false) return '';
  const text = readProfile().content.trim();
  if (!text) return '';
  return `Wissen über den Nutzer (vom Nutzer selbst gepflegt; nutze es nur, wenn es zur Frage passt):\n${text.slice(0, 6000)}`;
}

/** Projekt des Chats (oder `null`). */
function projectIdOf(convId: string): string | null {
  const row = db.prepare('SELECT project_id FROM conversations WHERE id = ?').get(convId) as
    | { project_id: string | null }
    | undefined;
  return row?.project_id ?? null;
}

/**
 * Projekt und Erinnerungen für den Systemprompt: die globalen plus die des Projekts. Die Erinnerungen, die zur
 * letzten Nutzernachricht passen, stehen vorn (Gedächtnissuche), danach die neuesten. Begrenzt auf 4 000 Zeichen.
 */
async function contextBlock(convId: string, userText: string): Promise<string> {
  const pid = projectIdOf(convId);
  const parts: string[] = [];
  const project = pid ? getProject(pid) : null;
  if (project) {
    const desc = project.description ? ` Beschreibung: ${project.description.slice(0, 2000)}` : '';
    parts.push(`Der Chat gehört zum Projekt „${project.name}“ (Status: ${project.status}).${desc}`);
  }
  const all = listMemories();
  const inScope = (m: Memory): boolean => !m.projectId || m.projectId === pid;
  const relevant = userText ? await searchMemories(userText, all, 8, inScope).catch(() => []) : [];
  const seen = new Set(relevant.map((m) => m.id));
  const ordered = [...relevant, ...all.filter((m) => inScope(m) && !seen.has(m.id))];
  let memText = '';
  for (const m of ordered.slice(0, 30)) {
    const line = `- ${m.title}: ${m.content.slice(0, 300)}`;
    if (memText.length + line.length > 4000) break;
    memText += `${line}\n`;
  }
  if (memText) parts.push(`Erinnerungen des Nutzers (nutze sie nur, wenn sie zur Frage passen):\n${memText.trimEnd()}`);
  return parts.join('\n\n');
}

const ORIGIN_HINT =
  'Der Nutzer hat seinen aktuellen Standort freigegeben. Bei Routenfragen ohne Startort nicht nachfragen, sondern ask_route_agent mit dem Start „Aktueller Standort“ beauftragen.';

/** `location` aus der Anfrage; `null` bei ungültigen Angaben. */
function parseLocation(value: unknown): Origin | undefined | null {
  if (value === undefined) return undefined;
  const { lat, lon } = (value ?? {}) as { lat?: unknown; lon?: unknown };
  if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  return { lat, lon };
}

/** Fertige Antwort einer Firecrawl-Recherche; leer, wenn die Suche scheiterte oder über Vane lief. */
function researchAnswer(content: string): string {
  try {
    const r = JSON.parse(content) as { provider?: string; answer?: string };
    return r.provider === 'firecrawl' ? (r.answer ?? '').trim() : '';
  } catch {
    return '';
  }
}

/** Quellen aus Recherche-Ergebnissen als Markdown-Liste; wird unter die Antwort gehängt. */
function sourcesBlock(sources: { title: string; url: string }[]): string {
  const lines = sources.slice(0, 6).map((s) => {
    const title = (s.title || s.url).replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
    // Klammern und Leerzeichen kodieren, sonst endet der Markdown-Link mitten in der Adresse.
    const url = s.url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
    return `- [${title || url}](${url})`;
  });
  return `\n\n**Quellen**\n${lines.join('\n')}`;
}

async function runJob(job: Job, model: string, thinking: boolean, effort: Effort, systemPrompt: string, toolsOn: boolean, origin?: Origin) {
  const base = ollamaUrl();
  const { signal } = job.controller;
  let full = '';
  let error: string | undefined;
  let lastUser = '';
  const sources: { title: string; url: string }[] = [];
  const sentMessages: Delivered[] = []; // aus diesem Chat verschickte Meldungen, werden an die Antwort gehängt
  const codeAnswers: string[] = []; // Code aus dem Programmier-Agenten, wird direkt an die Antwort gehängt
  const stockItems: StockCardItem[] = []; // Aktienkarten, als Codeblock `stock` an die Antwort gehängt
  const weatherCards: WeatherCardData[] = []; // Wetterkarten, als Codeblock `weather` an die Antwort gehängt

  try {
    const history = historyFor(job.convId);
    lastUser = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
    let convo: ChatMessage[] = [
      { role: 'system' as const, content: [chatRules(toolsOn), systemPrompt.replace(/\bApex\b/g, () => assistantName()), profileBlock(), await contextBlock(job.convId, lastUser), origin ? ORIGIN_HINT : ''].filter(Boolean).join('\n\n') },
      ...history,
    ];
    let first = true;
    let useTools = toolsOn;
    // Denken gilt bis zum ersten Werkzeugaufruf; danach läuft die Antwort ohne Denken weiter.
    let thinkNow = thinking;
    let resolved = false;
    setPhase(job, thinkNow ? 'thinking' : 'sending');

    // Eindeutige Nachrichtenfrage: direkt an den News-Agenten, ohne dass das Modell ihn wählen muss (kleine Modelle
    // tun das oft nicht). Seine Antwort geht unverändert in den Chat; scheitert er, antwortet das Modell wie gewohnt.
    // Auch Folgefragen zu einer eben gezeigten Nachrichtenliste („fasse alles zusammen“) gehen an ihn.
    const lastReply = [...history].reverse().find((m) => m.role === 'assistant')?.content;
    const newsQuery = toolsOn && readSettings().newsShortcut !== false
      ? (isNewsQuestion(lastUser) ? lastUser : newsFollowUp(lastUser, lastReply))
      : null;
    if (newsQuery) {
      setPhase(job, 'tools');
      emit(job, { type: 'tool', names: 'ask_news_agent' });
      try {
        const answer = (await runSpecialistAgent('news', newsQuery)).answer.trim();
        if (answer) {
          first = false;
          setPhase(job, 'answering');
          full += answer;
          job.text += answer;
          emit(job, { type: 'token', text: answer });
          resolved = true;
        }
      } catch (err) {
        if (signal.aborted) throw err;
        notice(job, `News-Agent nicht erreichbar (${(err as Error).message.slice(0, 160)}) – das Modell antwortet ohne.`);
      }
      if (!resolved) setPhase(job, thinkNow ? 'thinking' : 'sending');
    }

    // Werkzeugaufrufe: bis zu 4 Runden Modell → Werkzeug → Modell. Unterstützt das Modell keine
    // Werkzeuge, meldet Ollama einen Fehler – dann ohne Werkzeuge erneut versuchen.
    // Modell ohne Werkzeug-Unterstützung: gar nicht erst Werkzeuge anbieten, sondern das klar sagen.
    // Ältere Ollama-Versionen liefern keine Fähigkeiten – dann bleiben Werkzeuge an.
    if (useTools && !resolved) {
      const caps = await capabilities(base, model);
      if (caps.length > 0 && !caps.includes('tools')) {
        useTools = false;
        notice(job, `${model} unterstützt keine Werkzeuge – ohne Werkzeuge geantwortet.`);
      }
    }

    // Nach 4 Werkzeugrunden gibt es noch eine letzte ohne Werkzeuge, damit das Modell das Ergebnis zusammenfasst.
    for (let round = 0; round < 5 && !resolved; round++) {
      let roundText = '';
      let result: { toolCalls?: ToolCall[] };
      try {
        result = await chatStream(base, {
          model,
          messages: convo,
          tools: useTools && round < 4 ? [...TOOLS, ...SPECIALIST_TOOLS, SUPERVISOR_TOOL, OPS_TOOL, PRICE_TOOL, COMM_TOOL, SCHEDULE_TOOL, SCHEDULE_TASK_TOOL] : undefined,
          think: thinkNow ? effort : false,
          signal,
          onThinking: (t) => {
            job.thinking += t;
            emit(job, { type: 'thinking', text: t });
          },
          onToken: (tok) => {
            if (first) {
              job.thinking = '';
              first = false;
              setPhase(job, 'answering');
            }
            roundText += tok;
            full += tok;
            job.text += tok;
            emit(job, { type: 'token', text: tok });
          },
        });
      } catch (err) {
        if (useTools && /tool/i.test((err as Error).message)) {
          useTools = false;
          notice(job, `Werkzeuge nicht verfügbar (${(err as Error).message.slice(0, 160)}) – ohne Werkzeuge erneut.`);
          round -= 1; // diese Runde ohne Werkzeuge wiederholen, zählt nicht mit
          continue;
        }
        throw err;
      }
      if (!result.toolCalls?.length) {
        resolved = true;
        break;
      }

      job.thinking = '';
      setPhase(job, 'tools');
      thinkNow = false;
      const names = result.toolCalls.map((c) => c.function.name).join(', ');
      const note = `${job.text ? '\n\n' : ''}🔧 ${names} …`;
      job.text += note;
      emit(job, { type: 'tool', names });

      const toolResults: ChatMessage[] = [];
      for (const call of result.toolCalls) {
        let content: string;
        if (call.function.name === 'schedule_task') {
          content = scheduleMessage(call.function.arguments, job.convId, 'task');
        } else if (['schedule_message', 'create_planner_task'].includes(call.function.name) && isDelayedWork(lastUser)) {
          content = JSON.stringify({ error: 'Dafür muss später etwas nachgesehen werden: nutze schedule_task.' });
        } else if (call.function.name === 'schedule_message') {
          content = scheduleMessage(call.function.arguments, job.convId);
        } else if (['ask_comm_agent', 'create_planner_task'].includes(call.function.name) && isDelayedSend(lastUser)) {
          // Sonst käme die Nachricht sofort bzw. nur als „Aufgabe fällig“ an.
          content = JSON.stringify({ error: 'Das ist eine Nachricht für später: nutze schedule_message.' });
        } else if (call.function.name === 'write_code') {
          const r = await writeCode(call.function.arguments);
          content = r.forModel;
          if (r.markdown) codeAnswers.push(r.markdown);
        } else if (call.function.name === 'get_weather') {
          const r = await weatherTool(call.function.arguments);
          content = r.forModel;
          if (r.card) weatherCards.push(r.card);
        } else {
          content =
            (await runSpecialistTool(call.function.name, call.function.arguments, stockItems, origin)) ??
            (await runSupervisorTool(call.function.name, call.function.arguments)) ??
            (await runOpsTool(call.function.name, call.function.arguments)) ??
            (await runPriceTool(call.function.name, call.function.arguments)) ??
            (await runCommTool(call.function.name, call.function.arguments, job.convId, sentMessages)) ??
            (await runTool(call.function.name, call.function.arguments));
        }
        toolResults.push({ role: 'tool', content });
        if (call.function.name === 'research') {
          try {
            const found = (JSON.parse(content) as { sources?: { title?: string; url?: string }[] }).sources ?? [];
            for (const s of found) {
              if (s.url && /^https?:\/\//.test(s.url) && !sources.some((x) => x.url === s.url)) {
                sources.push({ title: s.title ?? '', url: s.url });
              }
            }
          } catch {
            // ungültiges Ergebnis: ohne Quellen weitermachen
          }
        }
      }
      // Eine Recherche allein geht unverändert in den Chat: kleine Modelle kürzen die Antwort sonst oder „korrigieren“
      // sie mit veraltetem Wissen. Vane-Antworten können englisch sein, sie formuliert weiter das Modell.
      const direct = result.toolCalls.length === 1 && result.toolCalls[0].function.name === 'research' ? researchAnswer(toolResults[0].content) : '';
      if (direct) {
        const part = `${full ? '\n\n' : ''}${direct}`;
        full += part;
        job.text += `\n\n${direct}`;
        setPhase(job, 'answering');
        emit(job, { type: 'token', text: `\n\n${direct}` });
        resolved = true;
        break;
      }
      convo = [...convo, { role: 'assistant', content: roundText, tool_calls: result.toolCalls }, ...toolResults];
      setPhase(job, thinkNow ? 'thinking' : 'sending');
    }
    if (!resolved) error = 'Zu viele Werkzeugaufrufe in Folge – abgebrochen.';
    // Verschickte Meldungen stehen auch dann im Chat, wenn danach etwas schiefging.
    for (const m of sentMessages) {
      const part = `\n\n📨 **${m.title}**\n\n${m.text}`;
      full += part;
      job.text += part;
      emit(job, { type: 'token', text: part });
    }
    if (resolved) {
      for (const card of weatherCards) {
        const part = `\n\n${weatherBlock(card)}`;
        full += part;
        job.text += part;
        emit(job, { type: 'token', text: part });
      }
      if (stockItems.length) {
        const part = `\n\n${stockBlock(stockItems)}`;
        full += part;
        job.text += part;
        emit(job, { type: 'token', text: part });
      }
      for (const md of codeAnswers) {
        const part = `\n\n${md}`;
        full += part;
        job.text += part;
        emit(job, { type: 'token', text: part });
      }
    }
    if (resolved && sources.length) {
      const block = sourcesBlock(sources);
      full += block;
      job.text += block;
      emit(job, { type: 'token', text: block });
    }
    if (resolved) {
      const saved = saveLongCode(job.convId, full);
      if (saved.length) {
        const note = `\n\n${saved.map((p) => `Datei gespeichert: \`${p}\``).join('\n\n')}`;
        full += note;
        job.text += note;
        emit(job, { type: 'token', text: note });
      }
    }
  } catch (err) {
    // Vom Nutzer gestoppt: der bisherige Text wird trotzdem gespeichert, kein Fehler.
    if (!signal.aborted) error = (err as Error).message;
  }

  if (full) insertMessage(job.convId, 'assistant', full, model);
  // Gedächtnis-Agent: prüft den Austausch im Hintergrund, blockiert die Oberfläche nicht.
  if (full && !error && autoMemoryEnabled()) {
    const asked = (historyFor(job.convId).filter((m) => m.role === 'user').pop()?.content ?? '').trim();
    if (asked) void reviewExchange(asked, full, projectIdOf(job.convId));
  }
  if (error) {
    insertMessage(job.convId, 'error', error);
    emit(job, { type: 'error', message: error });
  }

  // Titel erzeugen, wenn das Gespräch noch keinen hat (erste Frage).
  const conv = db.prepare('SELECT title FROM conversations WHERE id = ?').get(job.convId) as { title: string } | undefined;
  if (conv && !conv.title) {
    const firstQuestion = (historyFor(job.convId).find((m) => m.role === 'user')?.content ?? '').trim();
    if (firstQuestion) {
      const generated = (await suggestTitle(base, model, firstQuestion)) || firstQuestion.slice(0, 60);
      db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(generated, job.convId);
    }
  }

  // Antwort melden, wo sie niemand sieht (Browser oder App); nicht bei Fehler oder Abbruch.
  // Ging aus diesem Chat schon eine Meldung ans Handy, keine zweite hinterher.
  const pushed = sentMessages.some((m) => (m.push?.sent ?? 0) > 0);
  if (full && !error && !pushed && !job.controller.signal.aborted) {
    void notifyChatReply(job.convId, full, job.appWatchers.size > 0).catch((e) => console.warn(`Chat-Meldung fehlgeschlagen: ${(e as Error).message}`));
  }

  jobs.delete(job.convId);
  emit(job, { type: 'done' });
  job.subscribers.clear();
}

export const chatRouter = Router();

/** Startet eine Antwort auf die Nachricht `text` im Gespräch `:id` (läuft im Hintergrund weiter). */
chatRouter.post('/chat/:id', (req, res) => {
  const convId = req.params.id;
  const conv = db.prepare('SELECT id FROM conversations WHERE id = ?').get(convId);
  if (!conv) return res.status(404).json({ error: 'Unterhaltung nicht gefunden' });
  if (jobs.has(convId)) return res.status(409).json({ error: 'Für dieses Gespräch läuft bereits eine Antwort' });

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ error: 'text ist erforderlich' });

  const s = readSettings();
  const bodyModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  const model = bodyModel || (typeof s.model === 'string' ? s.model : '');
  const toolsOn = req.body?.tools !== false; // CLI kann Werkzeuge abschalten
  // Aufwand und Denken können pro Nachricht überschrieben werden (die App speichert sie auf dem Gerät).
  const bodyEffort: unknown = req.body?.effort;
  if (bodyEffort !== undefined && bodyEffort !== 'low' && bodyEffort !== 'medium' && bodyEffort !== 'high') {
    return res.status(400).json({ error: 'effort muss low, medium oder high sein' });
  }
  if (req.body?.thinking !== undefined && typeof req.body.thinking !== 'boolean') {
    return res.status(400).json({ error: 'thinking muss true oder false sein' });
  }
  const origin = parseLocation(req.body?.location);
  if (origin === null) return res.status(400).json({ error: 'location braucht gültige Werte lat und lon' });
  if (!ollamaUrl()) return res.status(400).json({ error: 'Keine Ollama-Adresse hinterlegt' });
  if (!model) return res.status(400).json({ error: 'Kein Modell gewählt – bitte in den Einstellungen als verfügbar markieren.' });

  insertMessage(convId, 'user', text);
  const job: Job = {
    convId,
    phase: 'sending',
    text: '',
    thinking: '',
    controller: new AbortController(),
    subscribers: new Set(),
    appWatchers: new Set(),
  };
  jobs.set(convId, job);
  const effort: Effort = (bodyEffort as Effort | undefined) ?? (s.effort === 'low' || s.effort === 'high' ? s.effort : 'medium');
  const thinking = typeof req.body?.thinking === 'boolean' ? req.body.thinking : s.thinking !== false;
  const systemPrompt = typeof s.systemPrompt === 'string' ? s.systemPrompt : '';
  const done = beginRun('orchestrator', 'Chat-Antwort');
  void runJob(job, model, thinking, effort, systemPrompt, toolsOn, origin).then(
    () => done(),
    (e) => done(String(e)),
  );
  res.status(202).json({ ok: true });
});

/** Stoppt die laufende Antwort (der bisherige Text wird gespeichert). */
chatRouter.post('/chat/:id/stop', (req, res) => {
  jobs.get(req.params.id)?.controller.abort();
  res.json({ ok: true });
});

/** Laufende Antwort verfolgen: zuerst der bisherige Stand (`snapshot`), dann live. */
chatRouter.get('/chat/:id/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // nginx davor darf den Stream nicht puffern
  res.flushHeaders();

  const send = (name: string, data: unknown) => {
    res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const job = jobs.get(req.params.id);
  send('snapshot', { running: !!job, phase: job?.phase ?? 'idle', text: job?.text ?? '', thinking: job?.thinking ?? '' });
  if (!job) return res.end();

  const listener = (ev: JobEvent) => {
    send(ev.type, ev);
    if (ev.type === 'done') res.end();
  };
  job.subscribers.add(listener);
  const app = req.headers.authorization?.startsWith('Bearer ') ?? false;
  if (app) job.appWatchers.add(listener);
  req.on('close', () => {
    job.subscribers.delete(listener);
    job.appWatchers.delete(listener);
  });
});
