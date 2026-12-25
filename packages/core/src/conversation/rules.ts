import { readBillUtterance } from "./bill-talk";
import { readItemAmount } from "./quantity";
import { APPOINTMENT_TYPES, type AppointmentType } from "../health/appointments";
import { tripQuestion } from "../homebrain/insights";
import { readWhyQuestion } from "../homebrain/why";
import { extractItems } from "./clarify";
import type { HouseholdIntent, IntentAction } from "./intent";
import { parsePreference } from "./memory";
import { CALENDAR_SPAN_PHRASE, splitTrailingWhen, SPOKEN_DAY_PHRASE, TEMPORAL_PHRASE } from "./temporal";
import { TIME_PHRASE } from "./time-of-day";
import { isPlaceQuestion } from "../homeplaces/request";
import { readLikesQuestion } from "./likes";
import { readRelationQuestion } from "./relations";
import { isFamilyOverviewQuestion, isRosterQuestion } from "./roster";
import { readOpenScreen } from "./screens";
import { readRepeat, settleRepeat } from "./repeat-phrase";

/**
 * Rule-based understanding of the ordinary ways people ask (module 04, and
 * the product-direction update's "Talk to WonderHome" as a primary control
 * surface).
 *
 * Sits between the exact-match fixtures and a model. The fixtures answer
 * only the sentences they were taught, which is right for a regression
 * suite and wrong for a person — "add a grocery item of milk" and "add
 * coriander to the grocery list" are the same request, and a household
 * that gets "I did not follow that" for the first one stops talking to the
 * product. A model answers both, but only once a key is configured and the
 * provider is reachable; these rules are what holds in between, and the
 * safety net when a model answers "unknown" for something it plainly is.
 *
 * Every rule is a request, never an authorization, exactly like a fixture
 * or a model's output: permission, autonomy and entitlement are decided
 * afterwards on the intent, not here. Confidence is set the way a careful
 * person would set it — high for a plain, harmless request; deliberately
 * below the consequential threshold for "pay it", where guessing costs
 * money — so the existing clarification path still asks rather than acts.
 */

type Rule = {
  pattern: RegExp;
  read: (match: RegExpMatchArray, utterance: string) => Omit<HouseholdIntent, "actorMemberId" | "channel" | "utterance" | "understanding"> | null;
};

const WHEN_WORDS = "(?:the )?day after tomorrow|today|tonight|tomorrow|this (?:week|weekend|month|morning|afternoon|evening)|next (?:week|weekend|month|\\w+day)|on \\w+day|\\w+day";

const LIST_WORDS = "(?:grocery|groceries|shopping)(?: list)?|list";

/** Strips leading filler ("okay", "please", "can you") so one rule reads many phrasings. */
function core(utterance: string): string {
  return utterance
    .trim()
    .replace(/[.!?]+$/g, "")
    .replace(/^(?:ok(?:ay)?|so|hey|hi|hello|please|wonderhome|alright|right|um|uh|well)[,\s]+/i, "")
    // "No, I meant remove 500 grams of rice": the request the correction introduces.
    .replace(/^(?:no|sorry|oops)[,\s]+(?:i meant|i mean|i wanted to)\s+(?=(?:add|remove|take|put|buy|get|use)\b)/i, "")
    // "Yes, add 6" / "sure, add milk": the answer and the request together.
    .replace(/^(?:yes|yeah|yep|sure)[,\s]+(?=\S+\s)/i, "")
    .replace(/^(?:ok(?:ay)?)[,\s]+/i, "")
    .replace(/^(?:can|could|would|will) you (?:please )?/i, "")
    .replace(/^(?:please )?/i, "")
    .replace(/\s+please$/i, "")
    .replace(/\s+(?:right now|now|at the moment|at present|currently|for me|for us|these days)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/^(?:the|a|an|my|our)\s+/, "")
    .replace(/[^a-z0-9\s]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(".");
}

function lowerName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** "Sunita" → "sunita"; "the younger one" keeps its words, for the resolver to read as a relationship or an age. */
function personReference(value: string): string {
  const words = value.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
  return words.includes(" ") ? words.replace(/\s+/g, " ") : lowerName(words);
}

/** "dentist" → "dentist"; "my dentist" / "eye" / "skin" → the closest real appointment type; anything else → "other", never invented. */
const APPOINTMENT_TYPE_WORDS: Partial<Record<AppointmentType, readonly string[]>> = {
  dentist: ["dentist", "dental"],
  eye_care: ["eye", "eyes", "optometrist", "ophthalmologist"],
  physiotherapy: ["physio", "physiotherapy", "physiotherapist"],
  dermatology: ["skin", "derm", "dermatologist", "dermatology"],
  vaccination: ["vaccine", "vaccination", "jab", "shot"],
  mental_wellness: ["therapy", "therapist", "counsellor", "counselor", "psychiatrist", "psychologist"],
  diagnostic: ["scan", "x-ray", "xray", "blood test", "lab test", "diagnostic"],
  doctor: ["doctor", "gp", "physician", "checkup", "check-up"],
};

export function matchAppointmentType(text: string): AppointmentType {
  const lower = text.toLowerCase();
  for (const type of APPOINTMENT_TYPES) {
    const words = APPOINTMENT_TYPE_WORDS[type];
    if (words?.some((word) => lower.includes(word))) return type;
  }
  return "other";
}

/** "3" or "three" → 3, for "I want to walk three times a week" as readily as the digit form. */
const WORD_COUNTS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function countWord(value: string): number {
  const lower = value.toLowerCase();
  return WORD_COUNTS[lower] ?? Number(lower);
}

function item(value: string): string {
  return value
    .trim()
    .replace(/^(?:a|an|some|the|more)\s+/i, "")
    // "the same milk we bought last week" is the milk — the matcher finds
    // the one already tracked, so "same" never becomes part of a name.
    .replace(/^same\s+/i, "")
    .replace(/\s+(?:that\s+)?(?:we|i)\s+(?:bought|got|had|ordered|always get|usually get)(?:\s+(?:last\s+\w+|before|yesterday|last time))?$/i, "")
    .replace(/\s+(?:too|as well|also)$/i, "")
    .trim();
}

const REMIND_WHEN = `(?:${WHEN_WORDS})(?:\\s+(?:morning|afternoon|evening|night|after school|before dinner))?|after school|before dinner|this (?:morning|afternoon|evening)|in the (?:morning|afternoon|evening)`;

const TIME_WORDS = TIME_PHRASE;

const INNER_TIME = new RegExp(`\\s*\\b(?:at|@)\\s+(${TIME_PHRASE})(?![\\w:])`, "i");
const BARE_TIME = new RegExp(`\\s*\\b(\\d{1,2}(?:[:.]\\d{2}|\\s\\d{2}(?=\\s*[ap]\\.?m))?\\s*(?:'?\\s?o'?\\s?clock|[ap]\\.?m\\.?)|noon|midday)(?![\\w:])`, "i");
const NOT_A_GROCERY = /\b(?:hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?|times?|pm|am|o'?clock|people|persons?|kids|children|members|guests|rupees|rs|inr|steps|km|kms|miles|reps|sets|pages|marks|points|calls?|meetings?|emails?)\b/i;
const DATED_THING = /\b(?:party|birthday|bday|anniversary|match|recital|ptm|parents?[- ]teacher|meeting|class|classes|coaching|practice|tuition|exam|test|function|ceremony|wedding|show|concert|game|tournament|trip|outing|picnic|competition|annual day|sports day|project|homework|assignment|worksheet|plumber|electrician|carpenter|visit|comes|coming)\b/i;
const INNER_DAY = new RegExp(`\\s*\\b(?:for\\s+|on\\s+)?(${SPOKEN_DAY_PHRASE})\\b`, "i");

const ANY_MORE = /^(?:any ?(?:more|longer)|(?:every ?day|daily)(?: any ?more)?|now|please)$/i;
const END_VERB = "(?:stop|cancel|end|remove|delete|clear|turn off|switch off|get rid of)";

/** Which of the speaker's reminders to end, without how often it came: "take pills every day any more" is "take pills". */
function stopReminder(said: string | undefined) {
  // "Stop sending me reminders" is about what WonderHome sends on its own, not one they set.
  if (/^(?:sending|giving|showing)\b/i.test(said ?? "")) return null;
  const plain = (said ?? "").trim().replace(/[.!]+$/, "").replace(/\s+(?:any ?(?:more|longer)|please|now)$/i, "");
  const what = (readRepeat(plain)?.rest ?? plain).trim();
  const pointed = /^(?:it|that|this|them|those|all|daily|weekly|the)$/i.test(what);
  return { action: "stop_reminder" as const, target: { kind: "outcome" as const, reference: "reminders" }, parameters: what && !pointed ? { what } : {}, confidence: 0.9 };
}

/** A reminder's parameters: what, and when as the household said it. */
function reminder(what: string, when: string | undefined, time: string | undefined): Record<string, unknown> {
  // "…coriander while I'm on my way back from office", "…the plumber later":
  // a when the pattern could not capture, split off the thing itself.
  const split = when ? null : splitTrailingWhen(what.trim().replace(/[.!]+$/, ""));
  if (split) {
    what = split.what;
    when = split.when;
  }
  // "for tomorrow doctor appointment at 1 o'clock": the day and time said anywhere in it, taken out of what (2026-11-20).
  if (!time) {
    const at = INNER_TIME.exec(what) ?? BARE_TIME.exec(what);
    if (at) {
      time = at[1];
      what = `${what.slice(0, at.index)} ${what.slice(at.index + at[0].length)}`;
    }
  }
  if (!when) {
    const day = INNER_DAY.exec(what);
    if (day) {
      when = day[1];
      what = `${what.slice(0, day.index)} ${what.slice(day.index + day[0].length)}`;
    }
  }
  what = what.replace(/\s{2,}/g, " ").replace(/^(?:on|for)\s+/i, "").trim();
  return {
    what: what.trim().replace(/[.!]+$/, ""),
    ...(when ? { when: when.trim().toLowerCase() } : {}),
    ...(time ? { time: time.trim().toLowerCase() } : {}),
  };
}

/**
 * A link, a map, directions or a location is never something to buy: "add
 * maps link" asks for links in an answer, and is never asked "how much"
 * (the owner, 2026-10-27).
 */
export function notAThingToBuy(what: string): boolean {
  return /\b(?:links?|urls?|maps?|directions|locations?)\b/i.test(what);
}

/**
 * "Milk and bananas" is two things to add, not one called "milk and
 * bananas" — split the way an order's items are, so each is matched,
 * added or found already there on its own.
 */
function withItems(intent: Omit<HouseholdIntent, "actorMemberId" | "channel" | "utterance" | "understanding">) {
  if ((intent.action !== "add_to_list" && intent.action !== "remove_from_list") || typeof intent.parameters.item !== "string") return intent;
  if (!/,|;|&|\band\b|\bplus\b/i.test(intent.parameters.item)) return intent;
  const items = extractItems(intent.parameters.item);
  if (items.length < 2) return intent;
  const parameters: Record<string, unknown> = { ...intent.parameters, items };
  delete parameters.item;
  return { ...intent, parameters };
}


/**
 * "10 eggs", "2 kg potatoes and 1 litre milk" — counts of things, each with a
 * number. Anything without one (a headache, a meeting, a plan) is not a count
 * of what is at home, and the sentence is left to the rules after.
 */
function stockLines(said: string): string[] | null {
  const parts = (/,|;|&|\band\b|\bplus\b/i.test(said) ? extractItems(said) : [said]).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    const read = readItemAmount(part);
    if (!read.amount || !read.item || read.item.split(" ").length > 4) return null;
    if (/\b(?:kids?|children|sons?|daughters?|people|members|meetings?|appointments?|calls?|days?|hours?|minutes?|weeks?|months?|years?|bills?|questions?|ideas?|tickets?|classes|exams?|tests?)\b/i.test(read.item)) return null;
  }
  return parts;
}

/** A day in words or numbers: a weekday, a month, "today"/"tomorrow", "next week", or a day of the month. */
const SAYS_A_DAY = /\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b(?:today|tomorrow|tonight|next week)\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b\d{1,2}\/\d{1,2}\b/i;

const RULES: readonly Rule[] = [
  {
    // Being told about a dated thing without "is on" (2026-11-20): "Riya's birthday party on Saturday at 4",
    // "tomorrow 5pm cricket coaching for Manan", "tomorrow Manan ki school mein PTM hai 11 o'clock",
    // "Manan's science project is due next monday", "note that the plumber comes on monday".
    pattern: /^(?!(?:what|when|where|who|whom|which|how|why|is|are|am|was|were|do|does|did|can|could|will|would|should|any|move|shift|reschedule|change|push|remind(?:er)?|plan|add|set|track|show|tell|give|list|open|log|record|mark|pay|paid|book|cancel|order|buy|get|need)\b)(.+)$/i,
    read: (_match, utterance) =>
      !/\?\s*$/.test(utterance) &&
      SAYS_A_DAY.test(utterance) &&
      (DATED_THING.test(utterance) || /^(?:note|note down|make a note|fyi)\b/i.test(utterance)) &&
      !/\b(?:moved|postponed|cancel(?:led|ed)?|rescheduled|instead)\b/i.test(utterance)
        ? { action: "file_with_homesend", target: { kind: "unspecified" }, parameters: {}, confidence: 0.84 }
        : null,
  },
  {
    // Said as news, not asked: "family movie night sunday evening", "we're going to Lonavala this weekend" → a plan;
    // "dinner tonight is pasta", "make poha for breakfast on sunday" → the meal plan (2026-11-20).
    pattern: new RegExp(`^(?:we(?:'re| are) going (?:to|for) (.+?)|(family .+?|movie night|game night|picnic|outing)) (${WHEN_WORDS}(?: (?:morning|afternoon|evening|night))?)$`, "i"),
    read: (match) => ({ action: "plan_event", target: { kind: "event", reference: slug(match[1] ?? match[2]!) }, parameters: { what: (match[1] ?? match[2]!).trim().toLowerCase(), window: match[3]!.toLowerCase() }, confidence: 0.84 }),
  },
  {
    pattern: new RegExp(`^(breakfast|lunch|dinner|supper|snack) (${WHEN_WORDS}) (?:is|will be) (.+)$|^(?:make|cook|have|let'?s have) (.+? for (?:breakfast|lunch|dinner|supper|snack)(?: .+)?)$`, "i"),
    read: (match) => {
      const plan = readPlan(match[4] ?? `${match[3]} for ${match[1]} ${match[2]}`);
      if (!plan.what || !plan.window) return null;
      return { action: "plan_event", target: { kind: "event", reference: slug(plan.what) }, parameters: { what: plan.what, window: plan.window }, confidence: 0.84 };
    },
  },
  {
    // "My physio is at 5 tomorrow", "my dentist is on friday at 4".
    pattern: new RegExp(`^(?:my )(.{2,30}?)(?: appointment| appt| session)? is (?:(?:on )?(${WHEN_WORDS}) at (${TIME_PHRASE})|at (${TIME_PHRASE}) (?:on )?(${WHEN_WORDS}))$`, "i"),
    read: (match) => {
      const appointmentType = matchAppointmentType(match[1]!);
      if (appointmentType === "other") return null;
      return { action: "record_health_appointment", target: { kind: "member", reference: "self" }, parameters: { typeText: match[1]!.trim(), appointmentType, when: (match[2] ?? match[5])!.toLowerCase(), time: (match[3] ?? match[4])!.toLowerCase() }, confidence: 0.86 };
    },
  },
  // --- "Why?" — answered from what was recorded (HomeBrain 2.0, Wave 2 §10) --
  {
    // "Why are you asking for approval?", "Where did this date come from?",
    // "What did I just send you?" are questions about WonderHome's own
    // record, not about the home: read first, so no status rule below takes
    // "what changed since yesterday" for a general catch-up. The answer is
    // assembled from evidence on the server; nothing here decides it.
    pattern: /^.+$/,
    read: (_match, utterance) => {
      const why = readWhyQuestion(utterance);
      if (!why) return null;
      return {
        action: "ask_status",
        target: { kind: "unspecified" },
        parameters: { scope: "explain", explain: why.topic, ...(why.subject ? { subject: why.subject } : {}) },
        confidence: 0.96,
      };
    },
  },

  // --- Bills, recorded (11-010) -------------------------------------------------
  // Read before the list and the pantry, so "add the electricity bill" is a
  // bill and not a grocery, and "I paid the rent" is a payment noted, never
  // one made. Sentences that are not about a bill fall through.
  {
    pattern: /^.+$/,
    read: (_match, utterance) => readBillUtterance(utterance),
  },

  // --- Greetings, thanks, help ---------------------------------------------
  {
    // A hello in each language WonderHome speaks (story 22-005), so a
    // household answered by the rules alone is still greeted, not puzzled.
    pattern: /^(?:hi|hello|hey|hiya|there|wonderhome|good (?:morning|afternoon|evening|night)|namaste|namaskar|नमस्ते|नमस्कार|हैलो|hola|buenos días|buenas tardes|bonjour|bonsoir|salut|hallo|guten (?:morgen|tag|abend)|مرحبا|أهلا|السلام عليكم)(?:\s+(?:there|wonderhome))?$/i,
    read: () => ({ action: "greet", target: { kind: "unspecified" }, parameters: { kind: "greeting" }, confidence: 0.99 }),
  },
  {
    pattern: /^(?:thanks|thank you|thx|cheers|great,? thanks|perfect|awesome|nice|धन्यवाद|शुक्रिया|dhanyavad|shukriya|gracias|merci|danke|شكرا)(?:\s+\w+)?$/i,
    read: () => ({ action: "greet", target: { kind: "unspecified" }, parameters: { kind: "thanks" }, confidence: 0.99 }),
  },
  {
    // An emoji on its own ("👍", "🙏", "❤️") is a thank-you or a nod, never content (WhatsApp, 2026-11-22).
    pattern: /^(?:[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]\s*){1,6}$/u,
    read: () => ({ action: "greet", target: { kind: "unspecified" }, parameters: { kind: "thanks" }, confidence: 0.95 }),
  },
  {
    pattern: /^(?:help(?: me)?|what can you do(?: for me)?|what do you do|how do (?:you|i) (?:work|use this)|what can i (?:ask|say)(?: you)?|what are you|who are you)$/i,
    read: () => ({ action: "greet", target: { kind: "unspecified" }, parameters: { kind: "help" }, confidence: 0.99 }),
  },

  // --- "Put it on the calendar": what the conversation was about, or one question (IT-CORE-25)
  {
    pattern: /^(?:please\s+)?(?:put|add|schedule|save)\s+(it|that|this|them)\s+(?:on|in|to|into)\s+(?:the\s+|my\s+|our\s+)?(?:family\s+)?(?:calendar|diary|schedule)$/i,
    read: (match) => ({ action: "plan_event", target: { kind: "event" }, parameters: { what: match[1]!.toLowerCase() }, confidence: 0.86 }),
  },

  // --- Done on a screen, not here (integration tests IT-FAM-11/12, IT-HH-09) ------
  {
    pattern: /^(?:please\s+)?(?:make|set|turn)\s+([A-Za-z]+)\s+(?:into\s+)?(?:an?\s+)?(?:admin|administrator)$|^(?:please\s+)?(?:remove|take away|revoke)\s+([A-Za-z]+)'?s?\s+admin(?:istrator)?(?: (?:role|rights|access))?$/i,
    read: () => ({ action: "open_screen", target: { kind: "unspecified" }, parameters: { screen: "manage", because: "admin" }, confidence: 0.95 }),
  },
  {
    // A person, not a thing: "add a new family member called Riya", never "add a child's lunchbox to the list".
    pattern: /^(?:please\s+)?add\s+(?:a\s+)?(?:new\s+)?(?:family\s+)?(?:member|person|relative|child|kid|baby)(?:\s+(?:called|named)\s+.+|\s+to\s+(?:the\s+)?(?:family|household)|\s+for\s+.+)?$/i,
    read: () => ({ action: "open_screen", target: { kind: "unspecified" }, parameters: { screen: "family", because: "add_member" }, confidence: 0.95 }),
  },
  {
    pattern: /^(?:please\s+)?add\s+(?:a\s+)?(?:new\s+)?(?:house\s?helper|helper|maid|cook|driver|nanny|gardener)(?:\s+(?:called|named)\s+.+|\s+for\s+.+)?$/i,
    read: () => ({ action: "open_screen", target: { kind: "unspecified" }, parameters: { screen: "househelper", because: "add_helper" }, confidence: 0.95 }),
  },
  {
    pattern: /^(?:please\s+)?(?:stop|don'?t|do not|never)\s+ask(?:ing)?\s+(?:me\s+)?(?:before|first)\b|^(?:always\s+)?ask\s+(?:me\s+)?(?:first\s+)?before\s+(?:you\s+)?(?:do|act|change)\b|^(?:just\s+)?do (?:things|it) without asking\b/i,
    read: () => ({ action: "open_screen", target: { kind: "unspecified" }, parameters: { screen: "settings", because: "asking" }, confidence: 0.95 }),
  },

  // --- Opening a screen ---------------------------------------------------------
  {
    // "Take me to the grocery list", "open the calendar", "go back to
    // HomeTalk": only a whole phrase that names one of WonderHome's screens
    // (screens.ts), so "show me tomorrow's schedule" stays a question.
    pattern: /^.+$/,
    read: (_match, utterance) => {
      const screen = readOpenScreen(utterance);
      return screen ? { action: "open_screen", target: { kind: "unspecified" }, parameters: { screen }, confidence: 0.95 } : null;
    },
  },

  // --- Who is in the household ------------------------------------------------
  {
    // "Who are the family members?" is answered from the member list itself
    // (roster.ts), so nobody without other records is left out.
    pattern: /^.+$/,
    // "What do you know about the family?" is the same list, each person at a
    // glance (`overview`), never "what's going on?" (the owner, 2026-10-21).
    read: (_match, utterance) =>
      isFamilyOverviewQuestion(utterance)
        ? { action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "people", overview: true }, confidence: 0.95 }
        : isRosterQuestion(utterance)
          ? { action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "people" }, confidence: 0.95 }
          : null,
  },

  // --- How the family is related ---------------------------------------------
  {
    // "Who is Asmi's father?", "how is Upasana related to Manan?": every row on
    // Members & roles' Relationships, both ways round (relations.ts).
    pattern: /^.+$/,
    read: (_match, utterance) => {
      const asked = readRelationQuestion(utterance);
      if (!asked) return null;
      const parameters =
        asked.kind === "of"
          ? { scope: "relations", relationOf: asked.name, word: asked.word }
          : asked.kind === "between"
            ? { scope: "relations", between: [asked.first, asked.second] }
            : { scope: "relations" };
      return { action: "ask_status", target: { kind: "unspecified" }, parameters, confidence: 0.93 };
    },
  },

  // --- What someone likes ----------------------------------------------------
  {
    // "What does Upasana like in food?" is answered from every record about
    // her (likes.ts), never only from the facts a model was shown.
    pattern: /^.+$/,
    read: (_match, utterance) => {
      const likes = readLikesQuestion(utterance);
      if (!likes) return null;
      // "What does the family like?", "who likes what?": everyone's records, person by person.
      if (likes.name === null) return { action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "likes", food: likes.food }, confidence: 0.93 };
      return { action: "ask_status", target: { kind: "member", reference: likes.name.toLowerCase() }, parameters: { scope: "likes", subject: likes.name, food: likes.food }, confidence: 0.93 };
    },
  },

  // --- When the family is free for a trip (14-033) ---------------------------
  {
    // "Which weekend is free for a trip?", "what's the best time for a 2-day
    // getaway?": a question HomeBrain answers from the calendar and the public
    // holidays. "Suggest a getaway" (where) is not this, and stays HomePlaces'.
    pattern: /^(?:what|when|which|is|are|any|how|show|upcoming|next)\b.*\b(?:getaways?|trips?|vacations?|holidays?|outings?|breaks?|staycations?|day out|long[- ]weekends?)\b/i,
    read: (_match, text) => (tripQuestion(text) ? { action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "home" }, confidence: 0.9 } : null),
  },

  // --- One person, at a glance (HomeBrain Sleep) ----------------------------
  {
    // "What do you know about Asmi?", "tell me about Manan": a question,
    // answered by HomeBrain from the person's own records, their profile first.
    pattern: /^(?:what (?:do|can) you (?:know|remember|tell me)|what(?:'s| is) on record|tell me(?: all| everything)?) about ([A-Za-z][A-Za-z'-]{1,30})\??$/i,
    read: (match) => {
      const name = match[1]!;
      if (/^(?:us|me|the|our|my|everyone|everybody|this|that|it|them|him|her)$/i.test(name)) return null;
      return { action: "ask_status", target: { kind: "member", reference: name.toLowerCase() }, parameters: { scope: "person", subject: name }, confidence: 0.9 };
    },
  },

  // --- Status: what is going on ---------------------------------------------
  {
    pattern: new RegExp(
      `^(?:(?:tell|show|give) me |what(?:'s| is|s) )?(?:what(?:'s| is|s) )?(?:going on|happening|up|new|the status|the summary|the latest|on my plate)(?: (?:in|at|with|around) (?:my |the |our )?(?:home|house|household|family|place))?(?: (${WHEN_WORDS}))?$`,
      "i",
    ),
    read: (match) => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: withWhen({ scope: "home" }, match[1]), confidence: 0.95 }),
  },
  {
    pattern: /^(?:what|anything|is there anything)(?: that)? (?:needs?|requires?) (?:my |our )?(?:attention|doing|looking at|me)(?: (?:today|now|this week))?$|^(?:what|anything|is there anything)(?: that)? (?:do )?(?:i|we) (?:need|should|have) to (?:do|know|look at|handle)(?: (?:today|now|this week|tomorrow))?$|^what are you (?:handling|doing|working on|taking care of)$|^(?:catch me up|update me|status|summary|brief me|how(?:'s| is| are) (?:everything|things|it going|the (?:house|home|family)))$/i,
    read: () => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "home" }, confidence: 0.95 }),
  },
  {
    // Hinglish (2026-11-22): "kal ka plan kya hai", "aaj kya hai", "is hafte ka schedule kya hai".
    pattern: /^(aaj|today|kal|tomorrow|is hafte|iss hafte|this week)(?:\s+(?:ka|ki|ke))?(?:\s+(?:plan|schedule|program|programme))?\s+kya\s+(?:hai|h)[\s?]*$/i,
    read: (match) => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "schedule", when: /^(?:aaj|today)/i.test(match[1]!) ? "today" : /^(?:kal|tomorrow)/i.test(match[1]!) ? "tomorrow" : "this week" }, confidence: 0.85 }),
  },
  {
    // "What's the plan", "what's coming up", "whats are the upcoming stuff",
    // "what's next" (the owner on WhatsApp, 2026-11-22): the days ahead,
    // asked with no span. Answered as "what's on this week" is, from the
    // calendar; a span or a day said is kept by the rules above.
    pattern: /^(?:so\s+|ok(?:ay)?\s+|and\s+)?(?:what(?:'s|s| is| are)?|whats are|wat'?s?)\s+(?:is\s+|are\s+)?(?:the\s+|our\s+|my\s+)?(?:plans?|upcoming(?:\s+(?:stuff|things|events|plans?))?|coming up|up next|next|lined up|happening|on)(?:\s+(?:stuff|things|events))?(?:\s+(?:for\s+(?:us|me|the family|the house|the week|the coming days)|then|now|ahead))?[\s?.!]*$/i,
    read: () => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "schedule", when: "this week" }, confidence: 0.9 }),
  },

  {
    pattern: new RegExp(`^(?:show me |what(?:'s| is|s) (?:on )?|tell me )?(?:my |our |the )?(?:schedule|plan|plans|agenda|calendar|day)(?: (?:for |on ))?(${WHEN_WORDS})?$|^what(?:'s| is|s) (?:on|happening) (${WHEN_WORDS})$|^(?:show me |what(?:'s| is|s) )(${WHEN_WORDS})(?:'s)? (?:schedule|plan|plans|agenda)$`, "i"),
    read: (match) => ({
      action: "ask_status",
      target: { kind: "unspecified" },
      parameters: withWhen({ scope: "schedule" }, match[1] ?? match[2] ?? match[3]),
      confidence: 0.94,
    }),
  },
  {
    pattern: /^(?:how(?:'s| is) )(\w+)(?:'s)? (.+?)(?: (?:going|coming along|doing|getting on))?$/i,
    read: (match) => ({
      action: "ask_status",
      target: { kind: "member", reference: lowerName(match[1]!) },
      parameters: { subject: match[2]!.trim() },
      confidence: 0.85,
    }),
  },
  {
    // "What health appointments do I have this month?" — a health-scoped
    // status question, read exactly like the schedule-scoped one above
    // (story 21-006). Health facts only reach the reply when the asking
    // member's own authorization allows it — this rule only recognizes the
    // question, it decides nothing about what may be shown.
    pattern: new RegExp(`^(?:what(?:'s| is|s)?\\s+)?(?:my |our )?health(?: appointments?| issues?| checkups?| records?)?(?: do (?:i|we) have)?(?: (${WHEN_WORDS}))?\\??$`, "i"),
    read: (match) => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: withWhen({ scope: "health" }, match[1]), confidence: 0.93 }),
  },

  {
    // "Do you see any events scheduled in December?", "what's coming up in the
    // next few months?", "any birthdays next month?" — a calendar question
    // over a month-sized span, which the day-word rules above do not reach.
    // Answered from the calendar itself for that span (hometalk-turn), never
    // from a week's facts. Only questions: a request to plan something is
    // never read as one.
    pattern: new RegExp(`\\b(${CALENDAR_SPAN_PHRASE})\\b`, "i"),
    read: (match, utterance) => {
      if (!/^(?:what|whats|what's|any|anything|is there|are there|do (?:you|we|i)|does|did|have (?:we|i)|show|tell|list|can you (?:see|show|tell|list)|which|how many)\b/i.test(utterance.trim())) return null;
      if (!/\b(?:events?|plans?|planned|scheduled|happening|on|coming(?: up)?|birthdays?|anniversar(?:y|ies)|holidays?|occasions?|calendar|anything|something)\b/i.test(utterance)) return null;
      return { action: "ask_status", target: { kind: "unspecified" }, parameters: withWhen({ scope: "schedule" }, match[1]!.replace(/^(?:in|for|during|over) /i, "")), confidence: 0.9 };
    },
  },

  {
    // The everyday questions a household asks in one breath — the voice
    // spec's own examples, and what Gemini Voice's tools and Alexa's carrier
    // phrases send (voice phase 6 golden set): "what's for dinner?", "do we
    // need milk?", "are we out of rice?", "do the kids have homework?",
    // "what homework does Asmi have?". Questions, answered by HomeBrain from
    // the facts; none of them asks for anything to change.
    pattern: new RegExp(
      `^(?:what(?:'s| is|s) for (?:breakfast|lunch|dinner|supper|tea)|what are we (?:having|eating)(?: for (?:breakfast|lunch|dinner|supper))?|do we (?:still )?(?:need|have)(?: enough| any)? .+|are we (?:out of|low on|running low on|running out of) .+|what(?:'s| is| are|s)? (?:running low|low|out of stock|on the (?:${LIST_WORDS}))|what (?:groceries|food|things|items) (?:are|do we|have we)\\b.*|(?:do|does) (?:the kids|the children|\\w+) (?:have|got) (?:any )?(?:homework|exams?|tests?|school ?work|assignments?)\\b.*|what (?:homework|school ?work|exams?|tests?|assignments?) (?:does|do|is|are) .+)(?: (${WHEN_WORDS}))?[?.!]*$`,
      "i",
    ),
    read: (match) => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: withWhen({ scope: "home" }, match[1]), confidence: 0.9 }),
  },

  // --- Agents: run the specialists for real ----------------------------------
  {
    // The literal trigger for 14-007's specialists, made real: unlike
    // "what's going on" (read from the agenda already gathered for this
    // reply), this actually runs the household's agents and reports what
    // they found or did.
    pattern: /^(?:check on things|check my household|run (?:my |a |the )?agents?(?: check)?|what do my agents see|run a check|check for anything my agents can handle)$/i,
    read: () => ({ action: "check_agents", target: { kind: "unspecified" }, parameters: {}, confidence: 0.97 }),
  },

  {
    // The many other ways of asking the same thing — "what is the current
    // situation", "what needs attention right now", "what's going on in my
    // family right now". A question about the home, with none of the verbs
    // that would make it a request, is a status question; the day word and
    // the schedule scope are kept when they were said.
    pattern: /^.+$/,
    read: (_match, utterance) => {
      if (!looksLikeStatusQuestion(utterance)) return null;
      const when = utterance.match(new RegExp(`\\b(${WHEN_WORDS})\\b`, "i"))?.[1];
      const scope = /\b(?:schedule|calendar|agenda|plans?)\b/i.test(utterance) ? "schedule" : "home";
      return { action: "ask_status", target: { kind: "unspecified" }, parameters: withWhen({ scope }, when), confidence: 0.82 };
    },
  },

  {
    // "When is my next checkup?" — a question about the home, answered by
    // HomeBrain from the facts.
    pattern: /^(?:when|what time)(?:'s| is| are| was| will| do| does)\b.+$/i,
    read: () => ({ action: "ask_status", target: { kind: "unspecified" }, parameters: { scope: "home" }, confidence: 0.82 }),
  },

  // --- Meals ---------------------------------------------------------------------
  {
    // The Meals screen's own "Change meal" link says exactly this; a person
    // says it too. With a dish it is a plan to remember; without one it is
    // a question back — never "I did not follow that".
    pattern: /^(?:change|swap|replace|update)\s+(?:the |my |our |today'?s |tomorrow'?s )?(breakfast|lunch|dinner|supper|snack)(?: plan| menu)?(?:\s+(?:on|for)\s+([0-9]{4}-[0-9]{2}-[0-9]{2}|today|tonight|tomorrow|\w+day))?(?:\s+(?:to|with|for)\s+(.+))?$/i,
    read: (match) => {
      const slot = match[1]!.toLowerCase() === "supper" ? "dinner" : match[1]!.toLowerCase();
      const day = describeDay(match[2]);
      const dish = match[3]?.trim().replace(/[.!]+$/, "");
      if (!dish) {
        return {
          action: "unknown",
          target: { kind: "outcome", reference: `meals.${slot}` },
          parameters: { clarify: `What would you like for ${slot}${day ? ` ${day}` : ""}? Tell me the dish and I will note the change.` },
          confidence: 0,
        };
      }
      return {
        action: "set_preference",
        target: { kind: "outcome", reference: `meals.${slot}` },
        parameters: { statement: `${slot}${day ? ` ${day}` : ""}: ${dish}`, ...(match[2] ? { date: match[2].toLowerCase() } : {}) },
        confidence: 0.86,
      };
    },
  },

  // --- Lists: what a meal needs (Wave 4 §11) ---------------------------------
  {
    // "Make sure we have everything" — for the meal just planned, or the one
    // named. Grounding turns it into that recipe's ingredients, or asks.
    pattern: /^(?:make sure|check|see)(?: that| if)? we(?:'ve| have)?(?: got| have)? (?:everything|all the ingredients|what we need)(?: (?:we need )?(?:for|to make) (.+))?$/i,
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { ingredientsOf: match[1] ? item(match[1]) : "that" }, confidence: 0.86 }),
  },
  {
    // "Add what it needs to the list", "get the ingredients", "buy everything for it" —
    // the meal just discussed, as "make sure we have everything" reads it.
    pattern: new RegExp(`^(?:add|get|buy|put)\\s+(?:what (?:it|that|this|the meal|dinner|lunch|breakfast) needs|what we need for (?:it|that|this)|everything (?:it|that|this) needs|everything for (?:it|that|this)|(?:all )?the ingredients(?: for (?:it|that|this))?|everything we need)(?:\\s+(?:to|on) (?:the |my |our )?(?:${LIST_WORDS}))?$`, "i"),
    read: () => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { ingredientsOf: "that" }, confidence: 0.86 }),
  },
  {
    pattern: new RegExp(`^(?:add|get|buy|put)\\s+(?:everything|all the ingredients|the ingredients|what we need)(?: we need)? (?:for|to make) (.+?)(?:\\s+(?:to|on) (?:the |my |our )?(?:${LIST_WORDS}))?$`, "i"),
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { ingredientsOf: item(match[1]!) }, confidence: 0.9 }),
  },

  // --- Reminders (Wave 4 §10) ---------------------------------------------------
  // "Stop reminding me to take pills", "cancel my reminder to call the bank" (HOME-38).
  { pattern: /^(?:please )?(?:stop|quit|don'?t|do not|no need to|you can stop) remind(?:ing)? me\b(?: (?:to|about|of|that|for) (.+))?(.*)$/i, read: (match) => (match[2]?.trim() && !ANY_MORE.test(match[2].trim()) ? null : stopReminder(match[1])) },
  { pattern: new RegExp(`^(?:please )?${END_VERB} (?:the |my |that |this |all )*(?:(?:daily|weekly|repeating|recurring) )?reminders?(?: (?:to|about|for|of|that) (.+))?$`, "i"), read: (match) => stopReminder(match[1]) },
  { pattern: new RegExp(`^(?:please )?${END_VERB} (?:the |my |that |this )?(.+?) reminders?(?: any ?more)?$`, "i"), read: (match) => stopReminder(match[1]) },
  { pattern: /^(?:i|we) (?:don'?t|do not|no longer) (?:need|want) (?:the |my |that |this |a |any )?(?:(.+?) )?reminders?(?: (?:to|about|for|of) (.+?))?(?: any ?(?:more|longer))?$/i, read: (match) => stopReminder(match[2] ?? match[1]) },
  { pattern: /^no more reminders?(?: (?:to|about|for|of) (.+))?$/i, read: (match) => stopReminder(match[1]) },
  {
    pattern: new RegExp(`^remind me (?:to|about|that) (.+?)(?:\\s+(${REMIND_WHEN}))?(?:\\s+at\\s+(${TIME_WORDS}))?$`, "i"),
    read: (match) => ({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: reminder(match[1]!, match[2], match[3]), confidence: 0.9 }),
  },
  {
    pattern: new RegExp(`^remind me (${REMIND_WHEN})(?:\\s+at\\s+(${TIME_WORDS}))? (?:to|about|that) (.+)$`, "i"),
    read: (match) => ({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: reminder(match[3]!, match[1], match[2]), confidence: 0.9 }),
  },
  {
    // "Set a reminder to call the plumber tomorrow", "create a reminder about
    // the school meeting" — the same reminder, said the way a voice assistant
    // is usually asked for one.
    pattern: new RegExp(`^(?:set|create|make|add|put)(?: me)?(?: an?)? reminder (?:to|about|for|that|of) (.+?)(?:\\s+(${REMIND_WHEN}))?(?:\\s+at\\s+(${TIME_WORDS}))?$`, "i"),
    read: (match) => ({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: reminder(match[1]!, match[2], match[3]), confidence: 0.9 }),
  },

  {
    // Any other reminder, the day and time said anywhere in it (2026-11-20):
    // "remind me day after tomorrow to renew car insurance", "remind me friday
    // 6 30 pm to collect the cake", "reminder tomorrow morning 8 o'clock gas
    // cylinder book karna", "remind me at quarter to 8 tomorrow to leave".
    pattern: /^(?:remind me|reminder|set (?:me )?(?:a )?reminder|add (?:a )?reminder)\b[,:]?\s+(.{3,})$/i,
    read: (match) => {
      const parameters = reminder(match[1]!, undefined, undefined);
      const what = String(parameters.what ?? "").replace(/^(?:to|about|that|of|for)\s+/i, "").replace(/\s+(?:karna|karna hai|karne ka)$/i, "").trim();
      if (!what || (!parameters.when && !parameters.time)) return null;
      return { action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { ...parameters, what }, confidence: 0.86 };
    },
  },

  {
    // An amount and a thing, and nothing else: "half kg tomatoes", "get 3 bottles
    // of coke for the party", "need 2 packets of bread" (2026-11-20).
    pattern: /^(?:(?:please\s+)?(?:get|buy|bring|need|we need|i need|also)\s+)?(.+?)(?:\s+for\s+(?:the\s+)?(?:party|guests|tonight|tomorrow|the week|dinner|lunch|breakfast|[a-z]+'s [a-z]+))?$/i,
    read: (match) => {
      const said = match[1]!.trim();
      const parts = extractItems(said);
      const lines = parts.length > 1 ? parts : [said];
      const amounts = lines.map((line) => readItemAmount(line));
      const plausible = amounts.every((read) => read.amount && read.item && read.item.split(/\s+/).length <= 4 && !/\d/.test(read.item) && !NOT_A_GROCERY.test(read.item) && !/\b(?:my|our|his|her|as|is|was|log|weight|bp|temperature|sugar|pulse)\b/i.test(read.item));
      if (!plausible) return null;
      return { action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: lines.length > 1 ? { items: lines } : { item: said }, confidence: 0.86 };
    },
  },

  // --- What is at home (Groceries Phase 2) ------------------------------------
  // First, so "I have 10 eggs" is a count and never a symptom or a preference.
  {
    // "We have 10 eggs (in the fridge)", "actually we've got 2 litres of milk", "there are 6 eggs".
    pattern: /^(?:actually,?\s+)?(?:(?:we|i)(?:'ve| have| still have| have got|'ve got| got| now have)|there(?:'s| is| are))\s+(.+)$/i,
    read: (match) => {
      const lines = stockLines(match[1]!);
      if (!lines) return null;
      return { action: "set_stock", target: { kind: "outcome", reference: "groceries.stocked" }, parameters: { items: lines }, confidence: 0.9 };
    },
  },
  {
    // "Used 2 eggs", "we used half a kilo of rice", "I finished 1 litre of milk".
    pattern: /^(?:we|i)?\s*(?:(?:have|'ve)\s+)?(?:used|used up|finished|cooked|ate|took)\s+(.+)$/i,
    read: (match) => {
      const lines = stockLines(match[1]!);
      if (!lines) return null;
      return { action: "use_stock", target: { kind: "outcome", reference: "groceries.stocked" }, parameters: { items: lines }, confidence: 0.88 };
    },
  },
  {
    // "Bought 2 kg potatoes and 1 litre milk", "we picked up the eggs".
    pattern: /^(?:we|i)?\s*(?:(?:have|'ve|just)\s+)*(?:bought|purchased|picked up|got)\s+(.+?)(?:\s+(?:today|yesterday|this morning|just now))?$/i,
    read: (match, utterance) => {
      const said = match[1]!.trim();
      const items = /,|;|&|\band\b|\bplus\b/i.test(said) ? extractItems(said) : [item(said)];
      const lines = items.map((entry) => entry.trim()).filter(Boolean);
      if (lines.length === 0 || lines.some((entry) => entry.split(" ").length > 6)) return null;
      // "Got" alone is too common to mean shopping unless an amount says so.
      if (/\bgot\b/i.test(utterance) && !/\bbought|purchased|picked up\b/i.test(utterance) && !lines.some((entry) => readItemAmount(entry).amount)) return null;
      if (lines.some((entry) => /\b(?:call|message|email|letter|ticket|job|idea|time|chance|appointment|reply)\b/i.test(entry))) return null;
      return { action: "mark_bought", target: { kind: "outcome", reference: "groceries.stocked" }, parameters: { items: lines }, confidence: 0.86 };
    },
  },

  // --- Lists: add something --------------------------------------------------
  {
    pattern: new RegExp(`^(?:add|put|get|buy|pick up|we need|need|i need|we're out of|we are out of|out of)\\s+(.+?)\\s+(?:to|on|in|onto|into|for)\\s+(?:the |my |our )?(?:${LIST_WORDS})(?: too| as well| also)?$`, "i"),
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: item(match[1]!) }, confidence: 0.96 }),
  },
  {
    pattern: new RegExp(`^(?:add|put|create|make|note)\\s+(?:a |an |new )?(?:grocery|groceries|shopping)(?: list)? (?:item|entry)(?: of| called| named| for|:)?\\s+(.+)$`, "i"),
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: item(match[1]!) }, confidence: 0.95 }),
  },
  {
    pattern: /^(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:the |my |our )?list(?: too| as well| also)?$/i,
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: item(match[1]!) }, confidence: 0.9 }),
  },
  {
    pattern: /^(?:we(?:'re| are) )?out of\s+(.+)$/i,
    read: (match) => ({ action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: item(match[1]!) }, confidence: 0.88 }),
  },
  {
    // "Remove the bananas" / "take milk off the list".
    pattern: new RegExp(`^(?:remove|take|delete|cross out|cross off|strike)\\s+(.+?)(?:\\s+(?:off|from)(?:\\s+(?:the |my |our )?(?:${LIST_WORDS}))?)?(?:\\s+off)?$`, "i"),
    read: (match) => {
      const what = item(match[1]!);
      if (!what || /\b(?:reminder|appointment|event|member|person|responsibility|helper)\b/i.test(what) || what.split(" ").length > 8) return null;
      return { action: "remove_from_list", target: { kind: "list", reference: "groceries" }, parameters: { item: what }, confidence: 0.86 };
    },
  },
  {
    // "Add milk and bananas" — no list named, so only plainly a thing or
    // two: anything with a destination or a time in it is some other request.
    pattern: /^add\s+(?:some |a |an |more )?(.+)$/i,
    read: (match) => {
      const what = item(match[1]!);
      if (/\b(?:to|into|onto|on|in|for|as|at|by|reminder|appointment|event|meeting|note|calendar|tomorrow|today|tonight)\b/i.test(what) || what.split(" ").length > 8 || notAThingToBuy(what)) return null;
      return { action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: what }, confidence: 0.86 };
    },
  },
  {
    pattern: /^(?:we need|i need|need|buy|get)\s+(?:some |a |an |more )?(.+)$/i,
    read: (match) => {
      const what = item(match[1]!);
      // "get ready for tomorrow" is not a shopping request.
      if (/^(?:ready|going|started|back|out|up|home|to |it |that |this |the )/i.test(what) || what.split(" ").length > 5 || notAThingToBuy(what)) return null;
      return { action: "add_to_list", target: { kind: "list", reference: "groceries" }, parameters: { item: what }, confidence: 0.78 };
    },
  },

  // --- Absence ------------------------------------------------------------------
  {
    pattern: new RegExp(
      `^((?:the |my |our )?(?:[A-Za-z]+)(?: one| kid| child| boy| girl)?)\\s+(?:won'?t be (?:here|in|around|coming|available|home|at home|back)|won'?t come|will not (?:come|be coming)|not coming|isn'?t (?:here|coming|available|in|home)|is (?:off sick|out sick|home sick|away|off|out|unavailable|on leave|not (?:coming|available|here|in|around|home)|sick|unwell|ill|travelling|traveling)|will be (?:away|off|out|unavailable)|can'?t (?:come|make it)|has (?:the day )?off|is taking (?:the day |a day |leave )?off)(?:\\s+(${WHEN_WORDS}))?$`,
      "i",
    ),
    read: (match) => ({
      action: "record_absence",
      target: { kind: "member", reference: personReference(match[1]!) },
      parameters: withWhen({}, match[2] ?? "today"),
      confidence: 0.92,
    }),
  },
  {
    // "I'm travelling to Delhi from friday to sunday", "we're away in Goa tomorrow": the speaker away, from its first day (2026-11-20).
    pattern: new RegExp(`^i(?:'m| am| will be|'ll be)\\s+(?:travelling|traveling|away|out of (?:town|station)|going out of (?:town|station)|on leave|off)(?:\\s+(?:to|in|at)\\s+[A-Za-z ]{2,30}?)?\\s+(?:from\\s+)?(${WHEN_WORDS})(?:\\s+(?:to|till|until)\\s+(?:${WHEN_WORDS}))?$`, "i"),
    read: (match) => ({ action: "record_absence", target: { kind: "member", reference: "self" }, parameters: withWhen({}, match[1]!), confidence: 0.88 }),
  },
  {
    pattern: new RegExp(`^(?:record|mark|note)(?: that)?\\s+([A-Za-z]+)(?:'s| is| as)?\\s+(?:away|off|absent|on leave|unavailable|leave)(?:\\s+(${WHEN_WORDS}))?$`, "i"),
    read: (match) => ({
      action: "record_absence",
      target: { kind: "member", reference: lowerName(match[1]!) },
      parameters: withWhen({}, match[2] ?? "today"),
      confidence: 0.92,
    }),
  },

  // --- Bills ----------------------------------------------------------------------
  {
    // Which bill isn't said. Before the named form, which read "pay the bill" as a bill called "the".
    pattern: /^pay (?:it|that|them|this|(?:(?:the|my|our|a|this|that) )?bills?)$/i,
    read: () => ({ action: "make_payment", target: { kind: "unspecified" }, parameters: {}, confidence: 0.42 }),
  },
  {
    pattern: /^pay (?:the |my |our )?(.+?) bill$/i,
    read: (match) => ({ action: "make_payment", target: { kind: "bill", reference: slug(match[1]!) }, parameters: {}, confidence: 0.9 }),
  },

  // --- Orders ---------------------------------------------------------------------
  {
    pattern: /^(?:order|reorder) (?:the )?(?:usual|same|regular|normal)(?: stuff| things| items| order)?$/i,
    read: () => ({ action: "order_items", target: { kind: "unspecified" }, parameters: {}, confidence: 0.55 }),
  },
  {
    pattern: /^(?:order|reorder)\s+(.+)$/i,
    read: (match) => ({ action: "order_items", target: { kind: "list", reference: "groceries" }, parameters: { items: item(match[1]!) }, confidence: 0.82 }),
  },
  {
    /**
     * The way people actually ask, which is rarely a command starting with
     * the verb: "I want you to add 3 eggs for order and a packet of milk
     * for order". Anchoring on "order"/"reorder" at the start missed all of
     * it, and the household then got asked what to order — by a product
     * that had just been told (story 04-011).
     */
    pattern:
      /^(?:i\s+(?:just\s+|already\s+)?(?:want|need|would like|said|told you)(?:\s+you)?(?:\s+to)?\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?(?:add|order|reorder|buy|get|purchase|put)\s+(.+?)\s+(?:for|to|on|into)\s+(?:the\s+)?(?:order|orders|shopping(?:\s+list)?|grocery(?:\s+list)?|groceries|list|basket|cart)\b.*$/i,
    read: (match) => ({
      action: "order_items",
      target: { kind: "list", reference: "groceries" },
      parameters: { items: extractItems(match[0]!) },
      confidence: 0.86,
    }),
  },

  // --- HomePlaces: "suggest somewhere for dinner tonight" ----------------------
  {
    // Read before "plan …", so "where can we go for dinner" is a place
    // question and not a plan. What it asks for is read again, in full, by
    // homeplaces/request.ts; this only recognises it.
    pattern: /^.+$/,
    read: (_match, utterance) =>
      isPlaceQuestion(utterance) ? { action: "find_places", target: { kind: "unspecified" }, parameters: { request: utterance.trim().slice(0, 300) }, confidence: 0.9 } : null,
  },

  // --- Planning and schedule --------------------------------------------------
  {
    pattern: /^plan (?:a |an |some |something )?(.+)$/i,
    read: (match) => {
      const plan = readPlan(match[1] ?? "");
      if (!plan.what && !plan.window) return null;
      const parameters: Record<string, unknown> = withWhen(plan.what ? { what: plan.what } : {}, plan.window ?? undefined, "window");
      if (plan.guests.length > 0) parameters.guests = plan.guests;
      return {
        action: "plan_event",
        target: { kind: "event", reference: plan.what ? slug(plan.what) : "family_time" },
        parameters,
        confidence: 0.86,
      };
    },
  },
  {
    pattern: /^(?:move|shift|reschedule|change|push)\s+(.+?)\s+(?:to|for)\s+(.+)$/i,
    // The words as said ("Manan's science project") ride along, so grounding
    // can find the one school item they name.
    read: (match) => ({ action: "adjust_schedule", target: { kind: "event", reference: slug(match[1]!) }, parameters: { to: match[2]!.trim().toLowerCase(), what: match[1]!.trim() }, confidence: 0.88 }),
  },
  {
    // "Protect Saturday evening for family time" — a protected block on the
    // family calendar, not a vague plan.
    pattern: /^(?:protect|block(?: out| off)?|keep|reserve|hold)\s+(.+?)\s+(?:free\s+)?for\s+(.+)$/i,
    read: (match) => ({
      action: "plan_event",
      target: { kind: "event", reference: slug(match[2]!) },
      parameters: { what: match[2]!.trim().replace(/^(?:some|a bit of)\s+/i, ""), window: match[1]!.trim().toLowerCase(), protected: true },
      confidence: 0.88,
    }),
  },

  // --- School: done ------------------------------------------------------------
  {
    pattern: /^(?:mark|tick off|set)\s+(?:([A-Za-z]+)'s\s+)?(.+?)\s+(?:as\s+)?(?:complete|completed|done|finished)$/i,
    read: (match) => ({
      action: "complete_school_item",
      target: match[1] ? { kind: "member", reference: lowerName(match[1]) } : { kind: "outcome", reference: "school" },
      parameters: { title: item(match[2]!) },
      confidence: 0.9,
    }),
  },
  {
    pattern: /^([A-Za-z]+)\s+(?:has\s+)?(?:finished|completed|done)\s+(?:(?:her|his|their)\s+)?(.+)$/i,
    read: (match) =>
      /^(?:i|we|you|they|it|that)$/i.test(match[1]!)
        ? null
        : { action: "complete_school_item", target: { kind: "member", reference: lowerName(match[1]!) }, parameters: { title: item(match[2]!) }, confidence: 0.85 },
  },

  // --- Home: something needs a repair ------------------------------------------
  {
    pattern: /^(?:raise|log|open|create|book|file)\s+(?:a\s+)?(?:service|repair|maintenance)\s+(?:request|call|ticket)(?:\s+for\s+(?:the\s+|our\s+|my\s+)?(.+))?$/i,
    read: (match) => ({ action: "raise_service_request", target: { kind: "outcome", reference: "home" }, parameters: match[1] ? { asset: match[1].trim() } : { asset: "it" }, confidence: 0.9 }),
  },
  {
    pattern: /^(?:the\s+|our\s+|my\s+)?([a-z][a-z ]{2,40}?)\s+((?:is|keeps)\s+making\s+(?:a|that|the|some|this|an?\s+\w+)?\s*(?:noise|sound)|is\s+(?:broken|leaking|not working|acting up|dripping)|isn'?t (?:working|cooling|heating|draining)|(?:is\s+)?not\s+(?:working|cooling|heating|draining|starting|spinning|turning on)|stopped working|won'?t\s+(?:start|turn on|work|drain|spin|cool)|keeps\s+\w+ing)(?:\s+again)?(?:\s+(?:in|at)\s+(?:the\s+|our\s+|my\s+)?[a-z ]{2,20})?$/i,
    read: (match) => ({ action: "raise_service_request", target: { kind: "outcome", reference: "home" }, parameters: { asset: match[1]!.trim(), symptom: match[2]!.trim().toLowerCase() }, confidence: 0.8 }),
  },

  // --- Payments: prepare ------------------------------------------------------------
  {
    pattern: /^(?:prepare|set up|get ready|line up)\s+(?:the |my |our )?(.+?)\s+(?:payment|bill)$/i,
    read: (match) => ({ action: "make_payment", target: { kind: "bill", reference: slug(match[1]!) }, parameters: {}, confidence: 0.9 }),
  },

  // --- Responsibilities --------------------------------------------------------
  {
    // "Who is responsible for the bills?" asks; it does not name a "Who".
    pattern: /^(?!(?:who|what|which|whom|whose|where|when|why|how)\b)([A-Za-z]+) (?:handles|takes|takes over|is responsible for|will do|does|owns|looks after|is in charge of|will handle)\s+(.+?)(?:\s+from now on| now| going forward)?$/i,
    read: (match) => ({
      action: "assign_responsibility",
      target: { kind: "member", reference: lowerName(match[1]!) },
      parameters: { outcomeKey: slug(match[2]!) },
      confidence: 0.86,
    }),
  },
  {
    pattern: /^(?:make|put|assign)\s+([A-Za-z]+)\s+(?:responsible for|in charge of|on)\s+(.+)$/i,
    // "Put it on the calendar" names no person and no duty: not an assignment.
    read: (match) =>
      /^(?:it|that|this|them|those|these|something|everything)$/i.test(match[1]!) || /^(?:the |my |our )?(?:calendar|diary|schedule|list|grocery list|shopping list)$/i.test(match[2]!.trim())
        ? null
        : {
      action: "assign_responsibility",
      target: { kind: "member", reference: lowerName(match[1]!) },
      parameters: { outcomeKey: slug(match[2]!) },
      confidence: 0.86,
    },
  },

  // --- Health (story 21-006) ------------------------------------------------------
  // Never a diagnosis, and never a direct write from this file — a rule only
  // ever produces an intent; the governed health service (createAppointment,
  // createIssue, setIssueStatus) is what actually records anything, exactly
  // the same "request, not authorization" shape every other rule already
  // keeps. Placed before "Preferences" below, since "I have X" would
  // otherwise be read as a stated preference rather than a symptom.
  {
    pattern: new RegExp(
      `^i(?:'ve| have)(?: got)? (?:a |an )?(.+?) appointment(?:\\s+(?:on\\s+|for\\s+)?(${WHEN_WORDS}|\\d{4}-\\d{2}-\\d{2}))?(?:\\s+at\\s+(${TIME_PHRASE}))?$`,
      "i",
    ),
    read: (match) => {
      const appointmentType = matchAppointmentType(match[1]!);
      const parameters: Record<string, unknown> = { typeText: match[1]!.trim(), appointmentType };
      if (match[2]) parameters.when = match[2].trim().toLowerCase();
      if (match[3]) parameters.time = match[3].trim().toLowerCase();
      return { action: "record_health_appointment", target: { kind: "member", reference: "self" }, parameters, confidence: 0.88 };
    },
  },
  {
    // "Doctor appointment tomorrow at 1", "dentist appt friday 4pm": said as a note, a health kind, a day and a time.
    pattern: new RegExp(`^(?:my |a |an )?(.{2,30}?) (?:appointment|appt|check-?up)(?:\\s+(?:on\\s+|for\\s+)?(${WHEN_WORDS}|\\d{4}-\\d{2}-\\d{2}))(?:\\s+(?:at\\s+)?(${TIME_PHRASE}))$`, "i"),
    read: (match) => {
      const appointmentType = matchAppointmentType(match[1]!);
      if (appointmentType === "other") return null;
      return {
        action: "record_health_appointment",
        target: { kind: "member", reference: "self" },
        parameters: { typeText: match[1]!.trim(), appointmentType, when: match[2]!.trim().toLowerCase(), time: match[3]!.trim().toLowerCase() },
        confidence: 0.86,
      };
    },
  },
  {
    pattern: /^my (blood pressure|bp|weight|heart rate|pulse|temperature|blood sugar|sugar) (?:was|is)\s+(.+)$/i,
    read: (match) => ({
      action: "log_vital",
      target: { kind: "member", reference: "self" },
      parameters: { vital: match[1]!.toLowerCase(), reading: match[2]!.trim().replace(/[.!]+$/, "") },
      confidence: 0.9,
    }),
  },
  {
    pattern: /^(?:log|record) my (blood pressure|bp|weight|heart rate|pulse|temperature|blood sugar|sugar) as\s+(.+)$/i,
    read: (match) => ({
      action: "log_vital",
      target: { kind: "member", reference: "self" },
      parameters: { vital: match[1]!.toLowerCase(), reading: match[2]!.trim().replace(/[.!]+$/, "") },
      confidence: 0.9,
    }),
  },
  {
    pattern: /^i want to (.+?) (\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) times? a (day|week|month)$/i,
    read: (match) => ({
      action: "set_fitness_goal",
      target: { kind: "member", reference: "self" },
      parameters: { activity: match[1]!.trim(), timesPer: match[3]!.toLowerCase(), count: countWord(match[2]!) },
      confidence: 0.88,
    }),
  },
  {
    pattern: /^my (.+?) (?:is|are|has|have) (?:gone|better|resolved|cleared up|cleared|over|done|fine now)$/i,
    read: (match) => ({
      action: "resolve_health_issue",
      target: { kind: "member", reference: "self" },
      parameters: { label: match[1]!.trim() },
      confidence: 0.87,
    }),
  },
  {
    pattern: /^i(?:'ve| have)(?: had)? (?:a |an )?(.+?)(?:\s+since\s+(.+))?$/i,
    read: (match) => {
      const label = item(match[1]!);
      // The same discipline the grocery "i need X" rule already uses: a
      // short symptom-shaped noun, not a sentence about something else
      // that happens to start with "I have" or "I've had".
      if (
        label.split(" ").length > 5 ||
        /^(?:a |an )?(?:meeting|appointment|call|deadline|exam|test|idea|feeling|plan|question|thought)\b/i.test(label)
      ) {
        return null;
      }
      const params: Record<string, unknown> = { label };
      if (match[2]) params.since = match[2].trim().toLowerCase();
      return { action: "log_health_issue", target: { kind: "member", reference: "self" }, parameters: params, confidence: 0.83 };
    },
  },

  // --- Preferences ---------------------------------------------------------------
  {
    pattern: /^(?:actually,?\s+)?(?:we|i|the family|the kids)\s+(?:prefer|like|usually|always|want|have|eat|do)\s+(.+)$/i,
    read: (match, utterance) => preference(match[1]!, /^actually/i.test(utterance)),
  },
  {
    pattern: /^(?:remember|note|keep in mind)(?: that)?\s+(.+)$/i,
    read: (match, utterance) => preference(match[1]!, /^actually/i.test(utterance)),
  },
  {
    pattern: /^(?:actually,?\s+)(.+?) (?:is|are) (?:at|on) (.+)$/i,
    read: (match) => preference(`${match[1]} at ${match[2]}`, true),
  },
  {
    // "Asmi's karate grading is on Sunday 1 November at 9.30 am", "Asmi has a
    // Maths test on Friday 30 October" — being told about a new dated thing.
    // It goes to HomeSend to be read and checked like anything sent there
    // (the owner, 2026-10-25: a model read it as a move). Never a question,
    // never a move (those read above), and only with a day said in it.
    pattern: /^(?!(?:what|when|where|who|whom|which|how|why|is|are|am|was|were|do|does|did|can|could|will|would|should|any|move|shift|reschedule|change|push)\b)(.+?\s(?:is|are|will be)\s(?:on|this|next|tomorrow|today)\b.+|.+?\s(?:has|have)\s(?:a|an|her|his|their|our)\s.+?\s(?:on|this|next|tomorrow|today)\b.*)$/i,
    read: (_match, utterance) =>
      SAYS_A_DAY.test(utterance) && !/\b(?:moved|postponed|cancel(?:led|ed)?|rescheduled|instead)\b/i.test(utterance)
        ? { action: "file_with_homesend", target: { kind: "unspecified" }, parameters: {}, confidence: 0.86 }
        : null,
  },
  {
    // "Asmi doesn't like mushrooms", "Dad is allergic to peanuts", "actually
    // Asmi is okay with mushrooms now" — one person's stance on one thing,
    // keyed so a later change of mind replaces the earlier one (Wave 2 §8).
    // Last, so every more specific rule above reads its sentence first.
    pattern: /^.+$/,
    read: (_match, utterance) => {
      const parsed = parsePreference(utterance);
      if (!parsed) return null;
      const statement = utterance.trim().replace(/^actually,?\s+/i, "").replace(/[.!]+$/, "");
      return {
        action: "set_preference",
        target: { kind: "outcome", reference: parsed.key },
        parameters: { statement, ...(parsed.corrects ? { corrects: true } : {}) },
        confidence: 0.88,
      };
    },
  },
];

/**
 * A question about how the home is doing, in any of the ways people put it,
 * that carries none of the verbs that would make it a request. The specific
 * status rules above read the common phrasings precisely (and set the
 * schedule scope); this is the wide net under them.
 */
export function looksLikeStatusQuestion(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (/^(?:add|put|pay|order|buy|get|move|shift|reschedule|plan|remember|note|make|assign|record|mark|change|swap|replace|cancel|remove|delete|schedule|book|send|call|set|turn|remind)\b/.test(t)) return false;
  if (/^(?:we|i)\s+(?:need|want|prefer|like)\b/.test(t)) return false;
  const topic =
    /\b(?:going on|happening|situation|status|state of|overview|summary|latest|update|catch me up|what'?s up|attention|on my plate|to-?do|pending|outstanding|urgent|due|worry about|need(?:s|ed)? (?:me |my |our |us )?(?:to )?(?:do|know|look|handl|sort|attend|deal)|should (?:i|we) (?:know|do|worry|look)|how (?:are|is|'s) (?:things|everything|it going|the (?:house|home|family|household)|my (?:home|house|family)|our (?:home|house|family)|we doing))\b/;
  if (topic.test(t)) return true;
  return /^(?:what|how|is there|anything|are there|any)\b/.test(t) && /\b(?:home|house|household|family|today|tonight|now|week|weekend|tomorrow|day)\b/.test(t);
}

/** "2026-09-20" → "on Sat 20 Sep"; "tomorrow" → "tomorrow"; nothing → "". */
function describeDay(raw: string | undefined): string {
  if (!raw) return "";
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!iso) return raw.toLowerCase();
  const date = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12));
  if (Number.isNaN(date.getTime())) return raw;
  // Fixed names rather than Intl: ICU versions disagree on "Sep" vs "Sept".
  return `on ${DAY_NAMES[date.getUTCDay()]} ${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]}`;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * What a plan says (HomeBrain 4.0 §3.9): what it is, when, and who else is
 * asked. "A movie night on Friday this week" is a movie night on Friday
 * evening — the name says the time of day when the sentence does not — and
 * "a dinner party Saturday and invite the Sharmas" is a dinner party on
 * Saturday with guests, never an event called "dinner party Saturday and
 * invite the Sharmas".
 */
export function readPlan(text: string): { what: string; window: string | null; guests: string[] } {
  let rest = text.trim().replace(/[.!?]+$/, "");
  const guests: string[] = [];
  const invite = rest.match(/\s*(?:,\s*)?(?:and\s+)?(?:invite|inviting|with|ask|asking)\s+(?:the\s+)?(.+)$/i);
  if (invite && invite.index !== undefined && /^(?:invite|inviting|ask|asking)\b/i.test(invite[0].trim().replace(/^(?:,\s*)?and\s+/i, ""))) {
    guests.push(...invite[1]!.split(/\s*(?:,|\band\b)\s*/i).map((name) => name.trim()).filter(Boolean));
    rest = rest.slice(0, invite.index);
  }
  // "…with the Sharmas", "…with friends": people coming, not what is eaten (2026-11-20).
  const company = rest.match(/\s+with\s+((?:the\s+)?(?:[A-Z][\w'-]+(?:\s+(?:and|&)\s+[A-Z][\w'-]+)*|friends|family|neighbours|neighbors|cousins|grandparents|in-?laws))(?=\s|$)/);
  if (company && company.index !== undefined) {
    guests.push(...company[1]!.replace(/^the\s+/i, "").split(/\s*(?:,|\band\b|&)\s*/i).map((name) => name.trim()).filter(Boolean));
    rest = `${rest.slice(0, company.index)}${rest.slice(company.index + company[0].length)}`;
  }
  const WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
  rest = ` ${rest}`;
  // A time said at the end ("on Saturday at 8") belongs to the window.
  const clock = rest.match(new RegExp(`\\s+(?:at|@)\\s+(${TIME_PHRASE})$`, "i"));
  if (clock && clock.index !== undefined) rest = rest.slice(0, clock.index);
  const when = rest.match(new RegExp(`(?:\\s+(?:for|on|this|next))?\\s+((?:this |next )?${WEEKDAY}(?: (?:this|next) week)?(?: (?:morning|afternoon|evening|night))?|today|tonight|(?:the )?day after tomorrow|(?:the )?\\d{1,2}(?:st|nd|rd|th)|tomorrow(?: (?:morning|afternoon|evening|night))?|this (?:week|weekend|month|morning|afternoon|evening)|next (?:week|weekend|month))$`, "i"));
  let window: string | null = null;
  if (when && when.index !== undefined) {
    window = when[1]!.toLowerCase();
    rest = rest.slice(0, when.index);
  }
  // "Friday this week" is this Friday.
  if (window) window = window.replace(new RegExp(`^(${WEEKDAY}) this week`), "this $1").replace(new RegExp(`^(${WEEKDAY}) next week`), "next $1");
  const what = rest.trim().replace(/\s*\b(?:for|on)$/i, "").trim();
  // A day with no time: the event's own name says when ("movie night", "dinner party").
  if (window && new RegExp(`^(?:(?:this|next) )?${WEEKDAY}$|^tomorrow$|^today$`).test(window)) {
    const part = partOfDayFor(what);
    if (part) window = withPartOfDay(window, part);
  }
  return { what, window, guests };
}

/**
 * The people a sentence says are coming: "…and invite the Sharmas", "dinner
 * with Riya and Dev". Only ever words that are in the sentence, with any day
 * or time after them left off.
 */
export function guestsSaid(utterance: string): string[] {
  const when = new RegExp(`\\s+(?:(?:on|at|for|this|next)\\s+)?(?:${TEMPORAL_PHRASE}|at\\s+${TIME_PHRASE})\\b.*$`, "i");
  return readPlan(utterance)
    .guests.map((name) => name.replace(when, "").replace(/^(?:the|our|my)\s+/i, "").trim())
    .filter((name) => name.length > 0 && name.length <= 60 && !/^(?:us|me|them|him|her|you|everyone|it)$/i.test(name));
}

/** The time of day an event's own name says ("movie night", "dinner party", "picnic"), or null. */
export function partOfDayFor(what: string): "night" | "morning" | "afternoon" | null {
  return /\bnight\b|\bmovie|\bparty\b|\bdinner\b|\bsleepover\b/i.test(what) ? "night" : /\bbreakfast\b|\bbrunch\b|\bmorning\b/i.test(what) ? "morning" : /\blunch\b|\bpicnic\b/i.test(what) ? "afternoon" : null;
}

/** A day phrase with that time of day added: "friday" → "friday night", "today" → "tonight". */
export function withPartOfDay(day: string, part: "night" | "morning" | "afternoon"): string {
  return /^today$/i.test(day.trim()) ? (part === "night" ? "tonight" : `this ${part}`) : `${day} ${part}`;
}

function withWhen(parameters: Record<string, unknown>, when: string | undefined, key = "when"): Record<string, unknown> {
  if (!when) return parameters;
  return { ...parameters, [key]: when.trim().toLowerCase().replace(/^on /, "") };
}

/** The key a stated fact is kept under: its meal, a bedtime, or its own first words. */
export function preferenceKey(statement: string): string {
  const text = statement.trim().replace(/[.!]+$/, "");
  const meal = text.match(/\b(breakfast|lunch|dinner|supper|snack|tea)\b/i)?.[1]?.toLowerCase();
  return meal ? `meals.${meal === "supper" ? "dinner" : meal}` : /\bbedtime\b/i.test(text) ? "kids.bedtime" : `household.${slug(text).split(".").slice(0, 3).join(".") || "preference"}`;
}

/** A stated preference becomes memory under a key the household could find again. */
function preference(statement: string, corrects: boolean): ReturnType<Rule["read"]> {
  const text = statement.trim().replace(/[.!]+$/, "");
  const time = text.match(/\b(?:at|by|around)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i)?.[1];

  const parameters: Record<string, unknown> = { statement: text };
  if (time) parameters.time = normaliseTime(time);
  if (corrects) parameters.corrects = true;

  return { action: "set_preference", target: { kind: "outcome", reference: preferenceKey(text) }, parameters, confidence: 0.9 };
}

/** "8", "8pm", "7:30 pm" → "20:00", "19:30". A bare hour ≤ 11 with no am/pm is read as evening for meals — the usual household reading of "dinner at 8". */
function normaliseTime(raw: string): string {
  const match = raw.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!match) return raw;
  let hour = Number(match[1]);
  const minute = match[2] ?? "00";
  const meridiem = match[3];
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (!meridiem && hour >= 1 && hour <= 11) hour += 12;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

/**
 * Reads an utterance against the rules, first match wins. Returns `unknown`
 * — the same shape a fixture miss produces — when nothing applies, so the
 * caller's clarification path is unchanged.
 */
/** Scopes of a question answered by rules from the whole record (roster.ts, relations.ts, likes.ts), never from facts a model was shown. */
const RULE_ANSWERED_SCOPES = new Set(["people", "relations", "likes"]);

/**
 * Whether the rules' reading of a turn is one the rules answer themselves:
 * a read whose answer is composed from every record by rules — who is in the
 * family, how people are related, who likes what — or a place question for
 * HomePlaces. Such a reading stands over a model's (engine.ts): it only ever
 * reads, so it can never do more than the person asked.
 */
export function rulesAnswerItself(intent: HouseholdIntent): boolean {
  if (intent.action === "find_places") return true;
  return intent.action === "ask_status" && typeof intent.parameters.scope === "string" && RULE_ANSWERED_SCOPES.has(intent.parameters.scope);
}

/** Whether a model already read the turn as the same rule-answered question. */
export function sameRuleReading(rules: HouseholdIntent, model: HouseholdIntent): boolean {
  return rules.action === model.action && (rules.action === "find_places" || rules.parameters.scope === model.parameters.scope);
}

const MEDICINE_ROUTINE = /^(?:i (?:need|have) to )?(?:take|have|give)\b.*\b(?:pills?|tablets?|medicines?|meds|medication|vitamins?|syrup|insulin|drops|dose|capsules?|antibiotics?|inhaler)\b/i;

export function resolveRuleIntent(
  utterance: string,
  context: { actorMemberId: string; channel: "text" | "voice" },
): HouseholdIntent {
  const text = core(utterance);

  // "Remind me every day to take pills" (HOME-19): how often is read first, and the rest is the reminder it always was.
  // "Take pills every day at 9" says no "remind me", and "take" is otherwise off the shopping list.
  const medicine = MEDICINE_ROUTINE.test(text);
  const repeat = medicine || /\bremind/i.test(text) ? readRepeat(text) : null;
  if (repeat) {
    const once = resolveRuleIntent(medicine ? `remind me to ${repeat.rest.replace(/^(?:i (?:need|have) to )/i, "")}` : repeat.rest, context);
    if (once.action === "set_reminder") return settleRepeat({ ...once, utterance, parameters: { ...once.parameters, repeat: repeat.phrase } });
  }

  for (const rule of RULES) {
    const match = text.match(rule.pattern);
    if (!match) continue;
    const read = rule.read(match, text);
    if (!read) continue;
    return {
      ...withItems(read),
      actorMemberId: context.actorMemberId,
      channel: context.channel,
      utterance,
      understanding: { source: "rules" },
    };
  }

  return {
    action: "unknown",
    actorMemberId: context.actorMemberId,
    target: { kind: "unspecified" },
    parameters: {},
    confidence: 0,
    channel: context.channel,
    utterance,
    understanding: { source: "rules" },
  };
}

/** The actions the rules can produce — for tests that assert coverage. */
export const RULE_ACTIONS: readonly IntentAction[] = [
  "file_with_homesend",
  "greet",
  "ask_status",
  "check_agents",
  "add_to_list",
  "set_reminder",
  "stop_reminder",
  "remove_from_list",
  "set_stock",
  "use_stock",
  "mark_bought",
  "complete_school_item",
  "raise_service_request",
  "record_absence",
  "make_payment",
  "add_bill",
  "record_bill_payment",
  "set_bill_amount",
  "order_items",
  "plan_event",
  "adjust_schedule",
  "assign_responsibility",
  "record_health_appointment",
  "log_vital",
  "set_fitness_goal",
  "resolve_health_issue",
  "log_health_issue",
  "set_preference",
  "find_places",
  "open_screen",
];
