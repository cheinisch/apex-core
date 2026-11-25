/**
 * Kurze, zufällige Begrüßungen und Verabschiedungen, abhängig von der Tageszeit in der Zeitzone des Nutzers.
 * Vorbild: rabbit-ai (`rabbit_ai/salutations.py`). Kein Modellaufruf, kein Remote-Dienst – der Endpunkt bleibt
 * schnell und vorhersagbar. Die Wortlisten sind bewusst kurz gehalten und müssen nicht mit rabbit-ai übereinstimmen.
 */
import { randomInt } from 'node:crypto';
import { isValidTimezone } from './timezone.js';

export const SALUTATION_KINDS = ['greeting', 'farewell'] as const;
export const SALUTATION_STYLES = ['normal', 'time'] as const;
export type SalutationKind = (typeof SALUTATION_KINDS)[number];
export type SalutationStyle = (typeof SALUTATION_STYLES)[number];
export type DayPeriod = 'morning' | 'midday' | 'afternoon' | 'evening' | 'night';

export interface Salutation {
  text: string;
  name: string | null;
  kind: SalutationKind;
  style: SalutationStyle;
  period: DayPeriod;
  timezone: string;
  localTime: string;
}

const GREETING_NORMAL = [
  'Hallo', 'Hey', 'Schön, dass du da bist', 'Willkommen zurück',
  'Da bist du ja', 'Freut mich, dich zu sehen', 'Moin',
  'Na, was gibt’s Neues', 'Schön, dass wir uns wiedersehen',
];

const FAREWELL_NORMAL = [
  'Bis bald', 'Mach’s gut', 'Wir hören uns', 'Bis zum nächsten Mal',
  'Lass es dir gutgehen', 'Pass auf dich auf', 'Tschüss',
  'Bis später', 'Komm gut durch den Tag',
];

const GREETING_TIME: Record<DayPeriod, string[]> = {
  morning: [
    'Guten Morgen', 'Morgenstund hat Gold im Mund', 'Früh auf den Beinen',
    'Auf in einen neuen Tag', 'Na, schon wach', 'Bereit für den Tag',
    'Die Sonne sagt Hallo', 'Einen wunderbaren Morgen',
    'Aufgewacht, die Welt wartet',
  ],
  midday: [
    'Mahlzeit', 'Guten Tag', 'Hallo zur Mittagszeit',
    'Zeit für eine kleine Pause', 'Halbzeit für heute',
    'Wie läuft dein Tag', 'Sonnige Mittagsgrüße',
  ],
  afternoon: [
    'Guten Tag', 'Schönen Nachmittag', 'Hallo am Nachmittag',
    'Wie läuft dein Nachmittag', 'Bereit für die nächste Runde',
    'Ein freundliches Hallo', 'Der Tag ist noch jung',
  ],
  evening: [
    'Guten Abend', 'Einen schönen Abend', 'Der Abend gehört dir',
    'Willkommen im Feierabend', 'Abendsonne und gute Laune',
    'Na, wie war dein Tag', 'Zeit zum Durchatmen',
    'Ein Abendgruß für dich', 'Die Sterne warten schon',
  ],
  night: [
    'Mondscheingeflüster', 'Noch wach', 'Ein Gruß aus der Nacht',
    'Die Sterne sagen Hallo', 'Nachtschwärmer unterwegs',
    'Hallo im Sternenlicht', 'Mitternachtsgedanken',
    'Schlaflos unter Sternen', 'Psst, die Nacht hört zu',
    'Nachtmodus aktiviert', 'Ein leises Hallo aus der Nacht',
  ],
};

const FAREWELL_TIME: Record<DayPeriod, string[]> = {
  morning: [
    'Hab einen guten Start in den Tag', 'Bis später und einen schönen Morgen',
    'Komm gut in den Tag', 'Viel Energie für heute',
    'Lass dir den Morgen nicht vermiesen',
  ],
  midday: [
    'Guten Appetit, falls du gleich isst', 'Genieß deine Mittagspause',
    'Bis später am Tag', 'Lass dir den Nachmittag gutgehen',
    'Eine entspannte Pause für dich',
  ],
  afternoon: [
    'Hab noch einen schönen Nachmittag', 'Bis später',
    'Komm gut durch den Rest des Tages', 'Genieß die letzten Sonnenstunden',
    'Mach dir einen entspannten Nachmittag',
  ],
  evening: [
    'Hab einen entspannten Abend', 'Genieß deinen Feierabend',
    'Komm gut zur Ruhe', 'Einen gemütlichen Abend noch',
    'Bis morgen und einen schönen Abend',
    'Lass den Tag schön ausklingen',
  ],
  night: [
    'Schlaf gut', 'Träum was Schönes', 'Bis zum nächsten Sternenfunkeln',
    'Die Sterne passen auf dich auf', 'Gute Nacht',
    'Mondlicht begleitet dich', 'Bis morgen, Nachtschwärmer',
    'Lass die Nacht ruhig werden', 'Der Mond sagt bis bald',
  ],
};

/** Phrasen, die als Frage enden (Fragezeichen statt Ausrufezeichen). */
const QUESTION_PHRASES = new Set([
  'Noch wach', 'Na, schon wach', 'Früh auf den Beinen',
  'Wie läuft dein Tag', 'Wie läuft dein Nachmittag', 'Na, wie war dein Tag',
  'Nachtschwärmer unterwegs', 'Mondscheingeflüster',
]);

export function periodForHour(hour: number): DayPeriod {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'midday';
  if (hour >= 14 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 23) return 'evening';
  return 'night';
}

/** Stunde, Wochentag (0 = Montag) und lokale Zeit in der Zeitzone. */
function localClock(date: Date, timezone: string): { hour: number; localTime: string; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = Number(get('hour'));
  const localTime = `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
  const day = new Date(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day'))));
  const weekday = (day.getUTCDay() + 6) % 7; // JS: So = 0 → hier Mo = 0, So = 6
  return { hour, localTime, weekday };
}

function pick(list: readonly string[]): string {
  return list[randomInt(list.length)];
}

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'] as const;

/** Begrüßungen, die nur an bestimmten Wochentagen oder Tageszeiten passen (aus rabbit-ai). */
function weekdayGreetings(period: DayPeriod, weekday: number): string[] {
  const dayName = WEEKDAYS[weekday];
  switch (period) {
    case 'morning':
      if (weekday >= 5) return [`Guten Morgen. Einen schönen ${dayName}`, `Einen schönen ${dayName}morgen`];
      if (weekday === 4) return ['Guten Morgen', 'Guten Morgen. Einen guten Start in den Freitag'];
      return ['Guten Morgen', 'Guten Morgen. Ich bin bereit'];
    case 'afternoon':
      return weekday === 6 ? ['Schönen Sonntag'] : [];
    case 'evening':
      return weekday === 6 ? ['Einen schönen Sonntagabend'] : [];
    case 'night':
      return [
        'Gute Nacht. Bist du noch wach?', 'Gute Nacht. Noch so spät wach?', 'Hallo. Noch wach?',
        'Guten Abend. Ganz schön spät', 'Gute Nacht. Was kann ich noch für dich tun?',
      ];
    default:
      return [];
  }
}

/**
 * Passende Begrüßungen für die Zeit: Die Tageszeit-Liste plus die Wochentags-Varianten. Am Wochenende
 * morgens gelten nur die Wochenend-Varianten, damit nie ein „Guten Morgen“ zu einem Samstagmorgen-Gruß
 * wird, der nicht passt.
 */
function timeGreetingPool(period: DayPeriod, weekday: number): string[] {
  const specific = weekdayGreetings(period, weekday);
  if (period === 'morning' && weekday >= 5) return specific;
  return [...GREETING_TIME[period], ...specific];
}

export function renderSalutation(opts: {
  kind: SalutationKind;
  style: SalutationStyle;
  timezone: string;
  name?: string | null;
  now?: Date;
}): Salutation {
  if (!(SALUTATION_KINDS as readonly string[]).includes(opts.kind)) throw new Error('Unbekannte Art');
  if (!(SALUTATION_STYLES as readonly string[]).includes(opts.style)) throw new Error('Unbekannter Stil');
  if (!isValidTimezone(opts.timezone)) throw new Error('Unbekannte IANA-Zeitzone');

  const { hour, localTime, weekday } = localClock(opts.now ?? new Date(), opts.timezone);
  const period = periodForHour(hour);

  let variants: readonly string[];
  if (opts.kind === 'greeting') {
    variants = opts.style === 'normal' ? GREETING_NORMAL : timeGreetingPool(period, weekday);
  } else {
    variants = opts.style === 'normal' ? FAREWELL_NORMAL : FAREWELL_TIME[period];
  }
  const phrase = pick(variants);
  const isQuestion = phrase.endsWith('?') || QUESTION_PHRASES.has(phrase);
  // Vorhandene Satzzeichen weglassen, damit der Name vor dem Schlusszeichen steht.
  const bare = phrase.replace(/[.!?]+$/, '');

  const name = String(opts.name ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, 64);

  return {
    text: bare + (name ? `, ${name}` : '') + (isQuestion ? '?' : '!'),
    name: name || null,
    kind: opts.kind,
    style: opts.style,
    period,
    timezone: opts.timezone,
    localTime,
  };
}
