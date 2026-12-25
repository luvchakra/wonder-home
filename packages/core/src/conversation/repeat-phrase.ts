import { expandSeries, type RecurrenceRule } from "../calendar/recurrence";
import type { HouseholdIntent } from "./intent";
import { atLocal, shiftDate } from "../notifications/timing";
import { formatHourMinute } from "./reminder-time";
import { localClock, resolveDay, shortDay, SPOKEN_DAY_PHRASE } from "./temporal";
import { dayHalfOf, otherHalf, readTimeOfDay, TIME_PHRASE, type DayHalfHint } from "./time-of-day";

/**
 * "Take pills every day" (HOME-19): how often a reminder comes back, read from
 * the words and never guessed. A phrase is read into the calendar's own
 * recurrence rule (`calendar/recurrence.ts`), so a repeating reminder and a
 * repeating event mean the same thing by "every other day".
 *
 * The rules and the model leave the phrase in `parameters.repeat`; grounding
 * and the executor both work out the moment from it here, so the reply never
 * names a day or time the reminder does not keep.
 */

export type RepeatReading = {
  /** The phrases that said it, joined: what `parameters.repeat` keeps, and what this reads back the same. */
  phrase: string;
  /** The sentence with those phrases taken out. */
  rest: string;
  freq: RecurrenceRule["freq"];
  interval: number;
  byWeekday: number[] | null;
  /** "every morning", "every day at night". */
  part: "morning" | "afternoon" | "evening" | "night" | null;
  /** "on the 5th of every month". */
  monthDay: number | null;
  /** "from tomorrow", as said. */
  start: string | null;
  /** "for 5 days", in days. */
  days: number | null;
  /** "until Friday", as said. */
  until: string | null;
  /** More than one time a day was asked for ("twice a day", "every 4 hours"); one reminder keeps one time. */
  several: boolean;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const DAY_NAME = "(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?";
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = `(?:\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
/** After "daily" and its like, only what a reminder's own words can go on with: "daily bread" is a thing, not how often. */
const AS_ADVERB = "(?=\\s*$|\\s*[,.]|\\s+(?:at|for|to|till|until|up ?to|from|starting|in the|about|that|morning|afternoon|evening|night|\\d))";

type Found = Partial<Pick<RepeatReading, "freq" | "interval" | "byWeekday" | "part" | "monthDay" | "several">>;

const count = (word: string): number => NUMBERS[word.toLowerCase()] ?? Number(word);
const weekday = (word: string): number => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(word.trim().toLowerCase().slice(0, 3));
const partOf = (word: string | undefined): RepeatReading["part"] => (word ? (word.toLowerCase() as RepeatReading["part"]) : null);

/** Tried in order; the first that matches says how often. */
const PATTERNS: readonly { pattern: RegExp; read: (match: RegExpExecArray) => Found | null }[] = [
  { pattern: new RegExp(`\\b(?:twice|thrice|${COUNT} times) (?:a|per|every|each) day\\b|\\b(?:twice|thrice) daily\\b`, "i"), read: () => ({ freq: "daily", several: true }) },
  { pattern: new RegExp(`\\bevery (?:few |${COUNT} )?(?:hours?|hrs?|minutes?|mins?)\\b|\\bhourly\\b`, "i"), read: () => ({ freq: "daily", several: true }) },
  { pattern: /\b(?:every (?:other|second|alternate) day|(?:on )?alternate days?)\b/i, read: () => ({ freq: "daily", interval: 2 }) },
  {
    // "Every alternate Sunday", "alternate Sundays", "every other Monday": that day, every second week.
    pattern: new RegExp(`\\b(?:every (?:other|second|alternate)|(?:on )?alternate) (${DAY_NAME}s?)(?![\\w'’])(?: (morning|afternoon|evening|night)\\b)?`, "i"),
    read: (match) => ({ freq: "weekly", interval: 2, byWeekday: daysIn(match[1]!), part: partOf(match[2]) }),
  },
  { pattern: /\b(?:every (?:other|second|alternate) week|(?:on )?alternate weeks)\b/i, read: () => ({ freq: "weekly", interval: 2 }) },
  {
    pattern: new RegExp(`\\bevery (${COUNT}) (day|week|month)s\\b`, "i"),
    read: (match) => {
      const interval = count(match[1]!);
      return interval >= 1 ? { freq: ({ day: "daily", week: "weekly", month: "monthly" } as const)[match[2]!.toLowerCase() as "day"], interval } : null;
    },
  },
  { pattern: /\b(?:every|each) (?:week ?day|working day)s?\b|\bon (?:week ?days|working days)\b/i, read: () => ({ freq: "weekly", byWeekday: [1, 2, 3, 4, 5] }) },
  { pattern: /\b(?:every|each) weekend\b|\bon weekends\b/i, read: () => ({ freq: "weekly", byWeekday: [0, 6] }) },
  {
    pattern: new RegExp(`\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(?:every|each) month\\b|\\b(?:every|each) month on (?:the )?(\\d{1,2})(?:st|nd|rd|th)?\\b`, "i"),
    read: (match) => {
      const day = Number(match[1] ?? match[2]);
      return day >= 1 && day <= 31 ? { freq: "monthly", monthDay: day } : null;
    },
  },
  {
    pattern: new RegExp(`\\b(?:every|each) (${DAY_NAME}s?(?:\\s*(?:,\\s*(?:and )?|and |& ?)\\s*(?:every |each )?${DAY_NAME}s?\\b)*)(?![\\w'’])(?: (morning|afternoon|evening|night)\\b)?`, "i"),
    read: (match) => ({ freq: "weekly", byWeekday: daysIn(match[1]!), part: partOf(match[2]) }),
  },
  {
    // "On Mondays and Thursdays": the plural says every one of them.
    pattern: new RegExp(`\\bon ((?:mon|tues|wednes|thurs|fri|satur|sun)days(?:\\s*(?:,\\s*(?:and )?|and |& ?)\\s*(?:mon|tues|wednes|thurs|fri|satur|sun)days?\\b)*)`, "i"),
    read: (match) => ({ freq: "weekly", byWeekday: daysIn(match[1]!) }),
  },
  { pattern: /\b(?:every|each) (morning|afternoon|evening|night)\b/i, read: (match) => ({ freq: "daily", part: partOf(match[1]) }) },
  { pattern: /\b(?:every|each)(?: single)? day\b(?!['’])(?: (?:in the |at )?(morning|afternoon|evening|night)\b)?/i, read: (match) => ({ freq: "daily", part: partOf(match[1]) }) },
  { pattern: new RegExp(`\\b(?:daily|everyday)${AS_ADVERB}(?: (?:in the |at )?(morning|afternoon|evening|night)\\b)?`, "i"), read: (match) => ({ freq: "daily", part: partOf(match[1]) }) },
  { pattern: /\b(?:har roz|har din|rozana|roz)\b/i, read: () => ({ freq: "daily" }) },
  { pattern: /\bhar (subah|shaam|sham|raat)\b/i, read: (match) => ({ freq: "daily", part: /^s(?:ub)/i.test(match[1]!) ? "morning" : /^r/i.test(match[1]!) ? "night" : "evening" }) },
  { pattern: new RegExp(`\\b(?:(?:every|each) week\\b|weekly${AS_ADVERB})`, "i"), read: () => ({ freq: "weekly" }) },
  { pattern: new RegExp(`\\b(?:(?:every|each) month\\b|monthly${AS_ADVERB})`, "i"), read: () => ({ freq: "monthly" }) },
  { pattern: new RegExp(`\\b(?:(?:every|each) year\\b|yearly${AS_ADVERB})`, "i"), read: () => ({ freq: "yearly" }) },
];

/** "A daily reminder to…": how often, said of the reminder itself. */
const KIND_OF_REMINDER = /\b(daily|weekly|monthly|yearly) (?=reminder\b)/i;
const LASTS = new RegExp(`\\s*\\bfor (?:the next |next )?(${COUNT}) (day|week|month)s?\\b`, "i");
const ENDS = new RegExp(`\\s*\\b(?:till|until|up ?to) (${SPOKEN_DAY_PHRASE})\\b`, "i");
const STARTS = new RegExp(`\\s*\\b(?:from|starting(?: from| on)?|beginning) (${SPOKEN_DAY_PHRASE})\\b`, "i");
/** "at 9am and 9pm", "at 8, 2 and 8pm": the times after the first. */
const MORE_TIMES = new RegExp(`(\\b(?:at\\s+)?${TIME_PHRASE})((?:\\s*(?:,|&|\\band\\b)\\s*(?:at\\s+)?(?:${TIME_PHRASE})(?![\\w:]))+)`, "i");

function daysIn(text: string): number[] {
  return [...new Set((text.match(new RegExp(DAY_NAME, "gi")) ?? []).map(weekday))].filter((day) => day >= 0).sort((a, b) => a - b);
}

/** How often a sentence asks to be reminded, or null when it says nothing of the kind. */
export function readRepeat(said: string | null | undefined): RepeatReading | null {
  if (!said) return null;
  let rest = said.replace(/\s+/g, " ").trim();
  const phrases: string[] = [];
  const take = (match: RegExpExecArray, keep = match[0]) => {
    phrases.push(keep.trim().toLowerCase());
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
  };

  let found: Found | null = null;
  const kind = KIND_OF_REMINDER.exec(rest);
  if (kind) {
    found = { freq: kind[1]!.toLowerCase() as RepeatReading["freq"] };
    take(kind);
  }
  for (const { pattern, read } of found ? [] : PATTERNS) {
    const match = pattern.exec(rest);
    const got = match && read(match);
    if (!match || !got) continue;
    found = got;
    take(match);
    break;
  }
  if (!found?.freq) return null;

  const lasts = LASTS.exec(rest);
  if (lasts) take(lasts);
  const ends = lasts ? null : ENDS.exec(rest);
  if (ends) take(ends);
  const starts = STARTS.exec(rest);
  if (starts) take(starts);
  // Digits alone are only times beside "at": "8 and 10" may be tablets.
  const more = MORE_TIMES.exec(rest);
  const several = found.several === true || (more !== null && /\bat\b|[ap]\.?m/i.test(more[0]));
  if (more && several) rest = `${rest.slice(0, more.index)}${more[1]}${rest.slice(more.index + more[0].length)}`;
  if (several && !found.several) phrases.unshift("twice a day");

  return {
    phrase: phrases.join(" "),
    rest: rest.replace(/\s+([,.!?])/g, "$1").replace(/\s{2,}/g, " ").replace(/[\s,]+$/, "").trim(),
    freq: found.freq,
    interval: found.interval ?? 1,
    byWeekday: found.byWeekday ?? null,
    part: found.part ?? null,
    monthDay: found.monthDay ?? null,
    start: starts ? starts[1]!.toLowerCase() : null,
    days: lasts ? count(lasts[1]!) * { day: 1, week: 7, month: 30 }[lasts[2]!.toLowerCase() as "day"] : null,
    until: ends ? ends[1]!.toLowerCase() : null,
    several,
  };
}

const SAID_TIME = new RegExp(`\\b(?:at|@|by)\\s+(${TIME_PHRASE})(?![\\w:])`, "i");
const BARE_TIME = new RegExp(`\\b(\\d{1,2}(?:[:.]\\d{2})?\\s*(?:'?\\s?o'?\\s?clock|a\\.?m\\.?|p\\.?m\\.?)|noon|midday)(?![\\w:])`, "i");

/**
 * A reminder that says how often, whoever read it: a model may leave "every
 * day" in the day, in what to be reminded of, or out altogether. How often
 * goes in `repeat`, and neither of the others keeps it.
 */
export function settleRepeat(intent: HouseholdIntent): HouseholdIntent {
  if (intent.action !== "set_reminder") return intent;
  const text = (key: string) => (typeof intent.parameters[key] === "string" ? (intent.parameters[key] as string) : null);
  const read = readRepeat(intent.utterance) ?? readRepeat(text("repeat")) ?? readRepeat(text("when"));
  if (!read) {
    if (intent.parameters.repeat === undefined) return intent;
    return { ...intent, parameters: Object.fromEntries(Object.entries(intent.parameters).filter(([key]) => key !== "repeat")) };
  }
  const rest = Object.fromEntries(Object.entries(intent.parameters).filter(([key]) => key !== "when"));
  const what = text("what");
  const time = text("time") ?? SAID_TIME.exec(read.rest)?.[1] ?? BARE_TIME.exec(read.rest)?.[1] ?? null;
  const firstTime = time ? (readTimes(time)[0] ?? time) : null;
  return {
    ...intent,
    parameters: {
      ...rest,
      repeat: movedTo(read, text("when")),
      ...(what ? { what: withoutRepeat(what) } : {}),
      ...(firstTime ? { time: firstTime.toLowerCase().trim() } : {}),
      // Several days on the calendar are an event's own repeat; this is the reminder alone.
      recordsThing: false,
    },
  };
}

/** A day said beside how often ("no, Friday"): the day a weekly one moves to, else the day it starts. */
function movedTo(read: RepeatReading, when: string | null): string {
  if (!when || readRepeat(when) || !new RegExp(`^${SPOKEN_DAY_PHRASE}$`, "i").test(when.trim())) return read.phrase;
  const named = when.trim().toLowerCase();
  if (read.freq === "weekly" && read.interval === 1) return read.byWeekday && read.byWeekday.length === 1 && new RegExp(`^${DAY_NAME}$`, "i").test(named) ? `every ${named}` : read.phrase;
  return read.start ? read.phrase : `${read.phrase} from ${named}`;
}

/** The separate times in "9am and 9pm". */
function readTimes(text: string): string[] {
  return text.split(/\s*(?:,|&|\band\b)\s*/i).map((part) => part.replace(/^at\s+/i, "").trim()).filter(Boolean);
}

/** What to be reminded of, with how often (and a dangling "every") taken out. */
function withoutRepeat(what: string): string {
  const cleaned = (readRepeat(what)?.rest ?? what).replace(/\s+(?:every|each|on)$/i, "").replace(/^(?:to|about|that)\s+/i, "").trim();
  return cleaned || what;
}

export type RepeatPlan =
  | {
      ok: true;
      rule: RecurrenceRule;
      /** The first time it comes. */
      at: Date;
      date: string;
      /** Minutes after midnight, on the household's clock. */
      minute: number;
      /** "every day", "every Monday and Thursday until Sun 28 Dec". */
      words: string;
      /** "9am" */
      time: string;
      several: boolean;
      assumedFrom?: string;
      otherTime?: string;
    }
  | { ok: false; question: string; slot: "day" | "time" };

/** The start of each part of the day a repeat may name with no time of its own. */
const PART_AT: Record<NonNullable<RepeatReading["part"]>, number> = { morning: 8 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 21 * 60 };

/** When a repeating reminder first comes, and the rule it keeps after that. */
export function planRepeat(
  phrase: string,
  timeText: string | null,
  options: { timezone: string; now: Date; context?: string },
): RepeatPlan | null {
  const read = readRepeat(phrase);
  if (!read) return null;
  const { timezone, now } = options;

  const hint: DayHalfHint = read.part ?? dayHalfOf(options.context);
  const said = timeText?.trim().toLowerCase() || null;
  const time = said ? readTimeOfDay(said, { hint }) : null;
  if (!time && !read.part) {
    const once = read.several ? "One reminder comes at one time a day. " : "";
    return { ok: false, slot: "time", question: `${once}What time should I remind you — for example "9am" or "6:30pm"?` };
  }
  const minute = time ? time.hour * 60 + time.minute : PART_AT[read.part!];

  const today = localClock(now, timezone).date;
  const from = read.start ? resolveDay(read.start, { timezone, now }) : today;
  if (!from || from < today) return { ok: false, slot: "day", question: "Which day should it start — today, tomorrow, or a date like \"2 Oct\"?" };

  // The first day from there that the rule allows and whose time is still ahead.
  let date: string | null = null;
  for (let ahead = 0; ahead <= 366 && !date; ahead += 1) {
    const day = shiftDate(from, ahead);
    const [year, month, dayOfMonth] = day.split("-").map(Number) as [number, number, number];
    if (read.byWeekday && !read.byWeekday.includes(new Date(Date.UTC(year, month - 1, dayOfMonth)).getUTCDay())) continue;
    if (read.monthDay && read.monthDay !== dayOfMonth) continue;
    if (atLocal(day, minute, timezone).getTime() > now.getTime() + 60_000) date = day;
  }
  if (!date) return { ok: false, slot: "day", question: "Which day should it start — today, tomorrow, or a date like \"2 Oct\"?" };

  const until = read.days ? shiftDate(date, read.days - 1) : read.until ? resolveDay(read.until, { timezone, now }) : null;
  if (until && until < date) return { ok: false, slot: "day", question: "That ends before it would start. Which day should the first reminder come?" };

  const rule: RecurrenceRule = {
    freq: read.freq,
    ...(read.interval > 1 ? { interval: read.interval } : {}),
    ...(read.byWeekday ? { byWeekday: read.byWeekday } : {}),
    ...(until ? { until } : {}),
  };
  return {
    ok: true,
    rule,
    at: atLocal(date, minute, timezone),
    date,
    minute,
    words: repeatWords(rule, date),
    time: formatHourMinute(Math.floor(minute / 60), minute % 60),
    several: read.several,
    ...(time?.assumed && said ? { assumedFrom: said, otherTime: formatHourMinute(otherHalf(time).hour, time.minute) } : {}),
  };
}

/** The first time after `after` that a series started on `from` comes, or null once it has ended. */
export function nextRepeat(rule: RecurrenceRule, from: string, minute: number, timezone: string, after: Date): Date | null {
  const start = atLocal(from, minute, timezone);
  const interval = rule.interval ?? 1;
  const reach = { daily: interval + 1, weekly: 7 * interval + 7, monthly: 31 * interval + 62, yearly: 366 * interval + 1462 }[rule.freq];
  const day = localClock(after, timezone).date;
  const first = day > from ? day : from;
  const upcoming = expandSeries({ start, end: new Date(start.getTime() + 60_000), allDay: false, timeZone: timezone, rule }, { from: first, to: shiftDate(first, reach) });
  return upcoming.find((occurrence) => occurrence.start.getTime() > after.getTime())?.start ?? null;
}

const list = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** A rule as a person says it. */
export function repeatWords(rule: RecurrenceRule, from: string): string {
  const interval = rule.interval ?? 1;
  const date = new Date(`${from}T00:00:00Z`);
  const days = rule.byWeekday ?? [date.getUTCDay()];
  const dayOfMonth = date.getUTCDate();
  const suffix = dayOfMonth % 10 === 1 && dayOfMonth !== 11 ? "st" : dayOfMonth % 10 === 2 && dayOfMonth !== 12 ? "nd" : dayOfMonth % 10 === 3 && dayOfMonth !== 13 ? "rd" : "th";
  const named = days.join() === "1,2,3,4,5" ? "weekday" : days.join() === "0,6" ? "Saturday and Sunday" : list(days.map((day) => WEEKDAYS[day]!));
  const often = {
    daily: interval === 1 ? "every day" : interval === 2 ? "every other day" : `every ${interval} days`,
    weekly: interval === 1 ? `every ${named}` : `every ${interval} weeks on ${named}`,
    monthly: `${interval === 1 ? "every month" : `every ${interval} months`} on the ${dayOfMonth}${suffix}`,
    yearly: `every year on ${shortDay(from).split(" ").slice(1).join(" ")}`,
  }[rule.freq];
  return rule.until ? `${often} until ${shortDay(rule.until)}` : often;
}
