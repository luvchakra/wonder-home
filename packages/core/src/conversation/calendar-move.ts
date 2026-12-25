import { atLocal, localMoment, shiftDate } from "../calendar/dates";
import { formatDate, formatTime } from "../context/format";
import { dayNamed } from "../homebrain/proposal-moment";
import { linkTo } from "./reply-format";
import { resolveTemporal, SPOKEN_DAY_PHRASE, type TemporalResolution } from "./temporal";
import { dayHalfOf, readTimeOfDay, TIME_PHRASE } from "./time-of-day";

/**
 * "Move karate to Friday at 5" — which calendar event is meant and exactly
 * when it moves to (2026-12-24: HomeTalk offered the move, then said it could
 * not do it). Pure: the household's own events in, one event and one new time
 * out, or the one thing to ask. The move itself is `family/event-detail.ts`
 * `moveEvent`, after the person's yes, with Undo.
 */

export type MovableEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  ownerMemberId: string | null;
  participantMemberIds: readonly string[];
  /** A repeating event: one occurrence cannot be moved on its own from here. */
  repeats: boolean;
  /** Read from a calendar the household subscribes to, which stays the one place it changes. */
  imported: boolean;
  /** Written for a health appointment, whose own record holds the time. */
  healthAppointment: boolean;
};

const DAY_IN_WORDS = new RegExp(`\\b(?:on\\s+|from\\s+)?${SPOKEN_DAY_PHRASE}(?:['’]s)?(?![\\w])`, "i");
const FROM_WHEN = /\s+from\s+.+$/i;
/** Words that say what kind of thing it is, not which one: "karate class" is Karate. */
const KIND_WORDS = new Set(["event", "class", "classes", "appointment", "meeting", "plan", "session", "practice", "thing", "entry", "calendar"]);
const FILLER = new Set(["the", "a", "an", "her", "his", "their", "my", "our", "with", "for", "of", "at", "on", "and", "to"]);

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !FILLER.has(word));
}

const sameWord = (have: string, word: string) => have === word || (word.length > 2 && have.startsWith(word)) || (have.length > 2 && word.startsWith(have));

/** The events the words name: every word is in the title, or names somebody the event is for. */
export function eventsNamed(said: string, events: readonly MovableEvent[], options: { now: Date; timezone: string; nameOf: (memberId: string) => string | null }): MovableEvent[] {
  const ahead = events.filter((event) => event.repeats || Date.parse(event.endsAt) > options.now.getTime());
  const fits = (words: readonly string[], among: readonly MovableEvent[]) => {
    if (words.length === 0) return [];
    const matches = among.filter((event) => {
      const title = wordsOf(event.title);
      const people = [event.ownerMemberId, ...event.participantMemberIds].flatMap((id) => (id ? wordsOf(options.nameOf(id) ?? "") : []));
      let named = false;
      return (
        words.every((word) => {
          if (title.some((have) => sameWord(have, word))) return (named = true);
          return people.includes(word) || KIND_WORDS.has(word);
        }) && named
      );
    });
    // "Dinner" when there is a "Dinner" and a "Dinner with the Shahs" is the one it says.
    const exact = matches.filter((event) => wordsOf(event.title).join(" ") === words.join(" "));
    return exact.length > 0 ? exact : matches;
  };

  const whole = fits(wordsOf(said), ahead);
  if (whole.length === 1) return whole;
  const bare = said.replace(DAY_IN_WORDS, " ").replace(FROM_WHEN, " ").trim();
  const day = dayNamed(said, options.now, options.timezone);
  const named = fits(wordsOf(bare), ahead);
  // "Tomorrow's walk" is the one on that day; a repeating one is on its days, so it stays a candidate.
  const onDay = day ? named.filter((event) => event.repeats || coversDay(event, day, options.timezone)) : named;
  return onDay.length > 0 ? onDay : whole;
}

function coversDay(event: MovableEvent, day: string, timezone: string): boolean {
  const last = new Date(Math.max(Date.parse(event.startsAt), Date.parse(event.endsAt) - 1));
  return localMoment(new Date(event.startsAt), timezone).dateKey <= day && day <= localMoment(last, timezone).dateKey;
}

/** What a choice between events is called: the title, with its day where two share a title. */
export function eventLabel(event: MovableEvent, among: readonly MovableEvent[], timezone: string): string {
  const shared = among.some((other) => other.id !== event.id && other.title.toLowerCase() === event.title.toLowerCase());
  return shared ? `${event.title} on ${formatDate(new Date(event.startsAt), timezone)}` : event.title;
}

/** Why this event cannot be moved from here, said with where it can be; null when it can. */
export function moveBlockedBy(event: MovableEvent, to: string): string | null {
  const page = linkTo(`/calendar/events/${event.id}`, "its own page");
  if (event.imported) return `**${event.title}** comes from a calendar you subscribe to, so it has to be changed there. I haven't moved anything.`;
  if (event.healthAppointment) return `**${event.title}** is a health appointment, so its time is changed under ${linkTo("/health", "Health & Fitness")}. I haven't moved anything.`;
  if (event.repeats) return `**${event.title}** repeats, and I can't move a repeating event from here yet. You can change it on ${page}. I haven't moved anything.`;
  if (/\b(?:every|each|daily|weekly|monthly|yearly)\b/i.test(to)) return `I can move **${event.title}** once, but making it repeat is done on ${page}. I haven't changed anything.`;
  return null;
}

export type MoveTime =
  | { kind: "move"; startsAt: string; endsAt: string; allDay: boolean; from: string; to: string }
  | { kind: "ask"; question: string }
  | { kind: "same"; at: string };

const AT_TIME = new RegExp(`(?:^|[\\s,])(?:at|@|by|around)\\s*(${TIME_PHRASE})(?![\\w:])`, "i");
/** A time that says it is one with no "at": "5pm", "17:30", "6 o'clock". Never the 2 of "2 oct". */
const MARKED_TIME = /(?:^|[\s,])((?:\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?m\b\.?|o'?\s?clock|baje)|\d{1,2}:\d{2}|noon|midday|midnight))(?![\w:])/i;

/** The day and the clock time in "Friday at 5", "17:30", "2 oct": either may be missing, and `unread` says a day was said that means none. */
export function dayAndTimeSaid(said: string, options: { now: Date; timezone: string; half?: "morning" | "evening" | null }): { day: TemporalResolution | null; clock: { hour: number; minute: number } | null; unread: boolean } {
  const { now, timezone } = options;
  const phrase = said.trim().toLowerCase();
  const found = AT_TIME.exec(phrase) ?? MARKED_TIME.exec(phrase);
  const bare = !found && readTimeOfDay(phrase) && !resolveTemporal(phrase, { timezone, now });
  const clockWords = found ? found[1]! : bare ? phrase : null;
  const dayWords = (found ? phrase.replace(found[0], " ") : bare ? "" : phrase).replace(/\s+/g, " ").trim().replace(/^(?:on|to|for)\b\s*/, "");
  const clock = clockWords ? readTimeOfDay(clockWords, { hint: dayHalfOf(phrase) ?? options.half ?? null }) : null;
  const day = dayWords ? resolveTemporal(dayWords, { timezone, now }) : null;
  return { day, clock, unread: Boolean(dayWords) && !day };
}

/** "Friday at 5", "5:20 am", "Saturday evening" → the event's exact new start and end, keeping its length. */
export function newTimeFor(event: MovableEvent, said: string, options: { now: Date; timezone: string }): MoveTime {
  const { now, timezone } = options;
  const start = new Date(event.startsAt);
  const end = new Date(event.endsAt);
  const was = localMoment(start, timezone);
  const lastDay = localMoment(new Date(Math.max(start.getTime(), end.getTime() - 1)), timezone).dateKey;
  // With no am or pm said, the event keeps to its own half of the day: a 5pm class moved "to 6" is at 6pm.
  const { day, clock, unread } = dayAndTimeSaid(said, { now, timezone, half: event.allDay ? null : was.minuteOfDay < 12 * 60 ? "morning" : "evening" });

  if (unread || (!day && !clock)) return { kind: "ask", question: `When should **${event.title}** move to? For example "Friday" or "Friday at 5pm".` };
  if (day?.precision === "range") return { kind: "ask", question: `Which day ${day.label.replace(/\s*\(.*\)$/, "")} should **${event.title}** move to?` };

  const newDay = day?.date ?? was.dateKey;
  const severalDays = event.allDay && lastDay !== was.dateKey;
  let startsAt: Date;
  let endsAt: Date;
  let allDay = event.allDay;
  if (event.allDay && (!clock || severalDays)) {
    // An all-day event stays all day, for as many days as it had.
    const by = Math.round((Date.parse(`${newDay}T00:00:00Z`) - Date.parse(`${was.dateKey}T00:00:00Z`)) / 86_400_000);
    const ended = localMoment(end, timezone);
    startsAt = atLocal(newDay, was.minuteOfDay, timezone);
    endsAt = atLocal(shiftDate(ended.dateKey, by), ended.minuteOfDay, timezone);
  } else {
    const part = day?.window ? { from: minuteOf(day.window.from), to: minuteOf(day.window.to) } : null;
    const keeps = !event.allDay && (!part || (was.minuteOfDay >= part.from && was.minuteOfDay < part.to));
    const minute = clock ? clock.hour * 60 + clock.minute : keeps ? was.minuteOfDay : part!.from;
    startsAt = atLocal(newDay, minute, timezone);
    // An all-day event given a time is held for an hour, as a new plan with only a start is.
    endsAt = new Date(startsAt.getTime() + (event.allDay ? 3_600_000 : end.getTime() - start.getTime()));
    allDay = false;
  }

  const over = allDay ? endsAt.getTime() <= now.getTime() : startsAt.getTime() <= now.getTime();
  if (startsAt.getTime() === start.getTime() && allDay === event.allDay) return { kind: "same", at: whenWords(startsAt, allDay, timezone) };
  if (over) return { kind: "ask", question: `${whenWords(startsAt, allDay, timezone)} has already passed. When should **${event.title}** move to?` };
  return {
    kind: "move",
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    allDay,
    from: whenWords(start, event.allDay, timezone),
    to: whenWords(startsAt, allDay, timezone),
  };
}

function minuteOf(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
}

/** "Fri 25 Sep, 5:00pm", or the day alone for an all-day event. */
export function whenWords(at: Date, allDay: boolean, timezone: string): string {
  return allDay ? formatDate(at, timezone) : `${formatDate(at, timezone)}, ${formatTime(at, timezone)}`;
}
