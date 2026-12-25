import { groceryFromRule } from "../homebrain/grocery-lesson";
import type { HouseholdRule } from "../homebrain/rules";
import { matchBill } from "./bill-talk";
import { readBareNumber, sayAmount } from "../commerce/bare-amount";
import { readAcrossUnits } from "../commerce/pack-amount";
import { bareItemOf, findGrocery, groceryCandidates } from "./grocery-actions";
import { readItemAmount } from "./quantity";
import type { GroceryItem } from "../commerce/inventory";
import type { AllergyStop } from "../meals/allergy";
import { matchCatalogRecipe } from "../meals/recipe-catalog";
import { formatHourMinute, reminderMoment } from "./reminder-time";
import { resolvePerson } from "../context/resolution";
import type { HouseholdContextItem } from "../context/types";
import { isConsequential, type HouseholdIntent } from "./intent";
import { anaphorOf, resolveAnaphor, whichOf, type FocusEntity, type ReferenceState } from "./references";
import { guestsSaid, partOfDayFor, preferenceKey, withPartOfDay } from "./rules";
import { dayWordInEnglish } from "./day-words";
import { dayAndTimeSaid, eventLabel, eventsNamed, moveBlockedBy, newTimeFor, type MovableEvent } from "./calendar-move";
import { dutiesNamed, type DutyRef } from "./duty";
import { localMoment } from "../calendar/dates";
import { isAdultOnly } from "../household/configuration";
import { linkTo } from "./reply-format";
import { daysOf, namesBothDays, resolveTemporal, splitTrailingWhen, TEMPORAL_PHRASE } from "./temporal";
import { dayHalfOf, readTimeOfDay, TIME_PHRASE } from "./time-of-day";
import { planRepeat } from "./repeat-phrase";
import type { OwnReminder } from "../notifications/repeating";

/**
 * Grounding (Wave 4 §6–§8): what the household *meant*, given this
 * household — after understanding, before any proposal exists.
 *
 * The understanding (a model or the rules) says what was said: a person
 * mention, a subject, a date phrase, a "that". This step turns those into
 * the household's actual records — a member id, a local date, the thing
 * "that" was — using deterministic code and the Wave 1 resolver, never the
 * model. Only a grounded intent reaches a proposal. When grounding cannot
 * settle something, the answer is one focused question, never a guess:
 * "Which person did you mean — Asmi or Manan?", "Do you mean the white
 * T-shirt from the school notice or printer paper?".
 *
 * Grounding never authorizes anything. Scope, entitlement, permission and
 * autonomy all still run afterwards, exactly as they would on an intent
 * that needed no grounding at all.
 */

export type Grounding =
  | { kind: "grounded"; intent: HouseholdIntent; focus: FocusEntity[] }
  /**
   * Understood, and nothing to propose: it is already so, or it cannot be done from here (2026-12-24). Said now,
   * never offered first and refused after the yes.
   */
  | { kind: "settled"; intent: HouseholdIntent; refused: boolean; text: string; focus: FocusEntity[] }
  | {
      kind: "clarify";
      /** The intent so far, carrying what it waits for, for the next turn to complete. */
      intent: HouseholdIntent;
      question: string;
      awaiting: Awaiting;
      candidates: FocusEntity[];
    };

/** What a grounding question waits for — read by `answerClarification`. */
export type Awaiting = "member" | "referent" | "day" | "time" | "item" | "quantity";

export type GroundingEnv = {
  /** The household's people, as the resolver's member items. */
  people: readonly HouseholdContextItem[];
  viewerMemberId: string;
  timezone: string;
  now: Date;
  /** Read on demand — most turns never need it. */
  references: () => Promise<ReferenceState>;
  /** The household's open bills (11-010), read only when a sentence is about one. */
  bills?: () => Promise<readonly { id: string; name: string; billType?: string | null }[]>;
  /** The household's recipes, read only when a plan might be a meal. */
  recipes?: () => Promise<readonly { id: string; name: string }[]>;
  /** WonderHome's recipe catalog (25-022): a dish the household has no recipe for yet can still be planned from it. */
  catalogRecipes?: () => Promise<readonly { slug: string; name: string }[]>;
  /** Who a dish is not safe for, before it is offered (HOME-20). `discreet` where the answer goes over WhatsApp. */
  allergies?: (dish: { name: string; recipeId: string | null; catalogSlug: string | null }) => Promise<(AllergyStop & { discreet?: boolean }) | null>;
  /** The ingredient names of a planned meal or a recipe, for "make sure we have everything". */
  ingredients?: (of: { mealId?: string | null; recipeId?: string | null }) => Promise<string[]>;
  /** Open school items, for "mark Asmi's worksheet done" and "move Manan's project to Friday". */
  schoolItems?: () => Promise<readonly SchoolItemRef[]>;
  /** What is ahead on the family calendar, through the speaker's own session, for "move karate to Friday at 5". */
  events?: () => Promise<readonly MovableEvent[]>;
  /** Who looks after what, for "make Upasana responsible for groceries". */
  duties?: () => Promise<readonly DutyRef[]>;
  /** The speaker's own reminders that are still to come or still open, for "stop reminding me to take pills" (HOME-38). */
  reminders?: () => Promise<readonly OwnReminder[]>;
  /** The household's appliances and fixtures, for "the washing machine is making that noise". */
  assets?: () => Promise<readonly { id: string; name: string }[]>;
  /** What the household keeps on its Groceries list, for "tomatoes or cherry tomatoes?". */
  groceries?: () => Promise<readonly GroceryItem[]>;
  /** The household's learned rules (14-069, `homebrain/rules.ts`): "atta" the household already told it means one grocery is not asked again. */
  rules?: () => Promise<readonly HouseholdRule[]>;
};

export type SchoolItemRef = { id: string; title: string; childMemberId: string; dueAt: string | null; status: string; dueTimeKnown?: boolean; endsAt?: string | null };

/** Parameters that carry a date phrase, and whether the action needs exactly one day from it. */
const DATE_KEYS = ["when", "date", "since", "to", "window"] as const;
const NEEDS_ONE_DAY: ReadonlySet<HouseholdIntent["action"]> = new Set(["record_absence", "record_health_appointment", "set_reminder"]);

/** Actions that carry a day, and the parameter the day belongs in. */
const DAY_KEY: Partial<Record<HouseholdIntent["action"], (typeof DATE_KEYS)[number]>> = {
  plan_meal: "when",
  plan_event: "when",
  set_reminder: "when",
  record_absence: "when",
  record_health_appointment: "when",
  adjust_schedule: "to",
};

/** Actions whose target is fixed by what they are — the same target the rules give them. */
const IMPLICIT_TARGET: Partial<Record<HouseholdIntent["action"], HouseholdIntent["target"]>> = {
  set_reminder: { kind: "outcome", reference: "reminders" },
  stop_reminder: { kind: "outcome", reference: "reminders" },
  raise_service_request: { kind: "outcome", reference: "home" },
  plan_meal: { kind: "outcome", reference: "meals" },
  // What is at home follows the groceries outcome's own autonomy (Groceries D6).
  set_stock: { kind: "outcome", reference: "groceries.stocked" },
  use_stock: { kind: "outcome", reference: "groceries.stocked" },
  mark_bought: { kind: "outcome", reference: "groceries.stocked" },
  // The owner, 2026-11-20: "🩺 Which one did you mean?" with nothing to pick, for his own doctor's appointment.
  record_health_appointment: { kind: "member", reference: "self" },
  log_health_issue: { kind: "member", reference: "self" },
  resolve_health_issue: { kind: "member", reference: "self" },
  log_vital: { kind: "member", reference: "self" },
  set_fitness_goal: { kind: "member", reference: "self" },
  add_to_list: { kind: "list", reference: "groceries" },
  remove_from_list: { kind: "list", reference: "groceries" },
  plan_event: { kind: "event" },
};

/** Grocery actions whose items may carry an amount ("6 more eggs") and may point back ("6 more"). */
const GROCERY_LINE_ACTIONS: ReadonlySet<HouseholdIntent["action"]> = new Set(["add_to_list", "remove_from_list", "set_stock", "use_stock", "mark_bought"]);

const SAID_DAY = new RegExp(`\\b(${TEMPORAL_PHRASE})\\b`, "i");

/**
 * The day the person said, when an understanding named the action but left
 * the day out, or filed it under a parameter it does not belong to (a model
 * once put "tonight" in `symptom`). It is read from the person's own words
 * with the same phrase pattern the rules use, then resolved like any other
 * phrase — the day is still decided here, never by the model.
 */
function recoverSaidDay(intent: HouseholdIntent): HouseholdIntent {
  const key = DAY_KEY[intent.action];
  // "Every monday" names no one day: how often is worked out on its own (`planRepeat`).
  if (!key || typeof intent.parameters.repeat === "string" || DATE_KEYS.some((dateKey) => typeof intent.parameters[dateKey] === "string" && String(intent.parameters[dateKey]).trim())) return intent;
  const said = SAID_DAY.exec(intent.utterance ?? "");
  if (!said?.[1]) return intent;
  return { ...intent, parameters: { ...intent.parameters, [key]: said[1].trim().toLowerCase() } };
}

/** Going away, rather than doing something on one of the days. */
const TRIP = /\b(?:trip|getaway|vacation|holiday(?:ing)?|travel(?:l?ing)?|staycation|(?:we(?:'re| are)|i(?:'m| am)) (?:going|off|heading|driving|flying) to(?! (?:the|a|an|have|do|be|see|get|make|plan|try|eat|watch|buy|meet)\b))\b/i;
/** A longer "trip" than this is asked about rather than written across the calendar. */
const LONGEST_TRIP_DAYS = 14;

/** Two days said with "to" between them: "from Friday to Sunday". */
const SAID_DAYS = new RegExp(`\\b(${TEMPORAL_PHRASE}\\s+(?:to|till|until|through)\\s+${TEMPORAL_PHRASE})\\b`, "i");
/** A clock time said for a plan: "at 8", "@ 7:30 pm". */
const PLAN_TIME = new RegExp(`(?:^|[\\s,])(?:at|@)\\s*(${TIME_PHRASE})(?![\\w:])`, "i");

/**
 * The clock time a plan was given, taken off the day it was said with: "Saturday at 8" is Saturday, at 8. A real
 * model passes the two on together, which no day reading knew (live run, 2026-12-24, HU-021), and the rules kept
 * only "Saturday night". The half of the day follows the words ("dinner ... at 8" is 8pm), as for a reminder.
 */
function takePlanTime(intent: HouseholdIntent): { intent: HouseholdIntent; time: { hour: number; minute: number } } | null {
  const parameters: Record<string, unknown> = { ...intent.parameters };
  let said = typeof parameters.time === "string" && parameters.time.trim() ? parameters.time : null;
  for (const key of ["window", "when"] as const) {
    const phrase = parameters[key];
    const match = typeof phrase === "string" ? PLAN_TIME.exec(phrase) : null;
    if (!match) continue;
    said ??= match[1]!;
    parameters[key] = (phrase as string).replace(match[0], " ").replace(/\s+/g, " ").trim() || "today";
  }
  said ??= PLAN_TIME.exec(intent.utterance ?? "")?.[1] ?? null;
  if (!said) return null;
  const hint = dayHalfOf([parameters.window, parameters.when, parameters.what, intent.utterance].filter((words) => typeof words === "string").join(" "));
  const time = readTimeOfDay(said, { hint });
  return time ? { intent: { ...intent, parameters }, time } : null;
}

/** The meals a plan can be for, and the words that say so. */
const SLOT_WORDS: Record<string, "breakfast" | "lunch" | "snack" | "dinner"> = {
  breakfast: "breakfast",
  lunch: "lunch",
  snack: "snack",
  snacks: "snack",
  dinner: "dinner",
  supper: "dinner",
};

/** Actions whose target is a member of the household, to be resolved to one. */
const MEMBER_TARGET: ReadonlySet<HouseholdIntent["action"]> = new Set(["record_absence", "assign_responsibility", "complete_school_item"]);

/** At or above this, a resolved person goes unremarked; below it the reply says "I think you mean …" (§20). */
export const CONFIDENT_AT = 0.9;

/**
 * The line a reply leads with when grounding was confident enough to act
 * but not certain (§20: "I think you mean …"). Null when there is nothing
 * to hedge. Raw numbers never reach the household; they stay on the intent
 * for evaluation.
 */
export function confidenceLead(intent: HouseholdIntent): string | null {
  // The household's model chose among the candidates the question would have offered (`ground-judge.ts`): said, so one word corrects it.
  if (typeof intent.parameters.judgedChoice === "string") return `I took it as ${intent.parameters.judgedChoice} — if not, say which.`;
  if (intent.parameters.groundedConfidence !== "medium" || typeof intent.parameters.memberName !== "string") return null;
  const from = typeof intent.parameters.groundedFrom === "string" ? intent.parameters.groundedFrom : null;
  return `I think you mean ${intent.parameters.memberName}${from ? ` (you said "${from}")` : ""} — if not, say who.`;
}

/** Set by grounding a calendar move, never read from a model or an earlier turn. */
const MOVE_FIELDS = ["moveStartsAt", "moveEndsAt", "moveAllDay", "movedFromStartsAt", "movedFrom", "movedTo", "ownEvent", "toResolved", "toTime"] as const;

/** Pronouns that point at a person rather than a thing. */
const PERSON_ANAPHOR = /^(?:him|her|he|she|them|they|the other one|the other child|the other kid|the other)$/i;

export async function groundIntent(intent: HouseholdIntent, env: GroundingEnv): Promise<Grounding> {
  let grounded: HouseholdIntent = recoverSaidDay({ ...intent, parameters: { ...intent.parameters }, target: { ...intent.target } });
  // Some actions' target is the action itself: a reminder is always the
  // speaker's own, a service request is always about the home. A model that
  // called it "unspecified" left nothing to choose between, so asking "which
  // one did you mean?" would be a question with no answer (live Gemini run,
  // 23 Sep 2026: "remind me to call the plumber tomorrow at 9am").
  const implicit = IMPLICIT_TARGET[grounded.action];
  if (implicit && grounded.target.kind === "unspecified") grounded = { ...grounded, target: { ...implicit } };
  // A fact stated with nothing it belongs under is kept under its own words, as the rules key it
  // ("the wifi password is on the fridge"; live run, 2026-12-24, HU-080: a real model names no key).
  if (grounded.action === "set_preference" && (grounded.target.kind === "unspecified" || !grounded.target.reference)) {
    grounded = { ...grounded, target: { kind: "outcome", reference: grounded.target.reference ?? preferenceKey(String(grounded.parameters.statement ?? grounded.utterance)) } };
  }
  const focus: FocusEntity[] = [];
  const at = env.now.toISOString();
  // What a move would write is worked out below, every time: nothing carried in stands for it.
  if (grounded.action === "adjust_schedule") for (const key of MOVE_FIELDS) delete grounded.parameters[key];

  const planTime = grounded.action === "plan_event" ? takePlanTime(grounded) : null;
  if (planTime) grounded = planTime.intent;
  // "I'm travelling to Delhi" is the speaker, whom a model may leave unnamed (live run, 2026-12-24, HU-056).
  if (grounded.action === "record_absence" && !grounded.target.reference && /^(?:i|i'm|i’m|i'll|i’ll|i've|i’ve)\b/i.test((grounded.utterance ?? "").trim())) {
    grounded = { ...grounded, target: { kind: "member", reference: "self" } };
  }
  // Away "from Friday to Sunday" is every one of those days, even where only the first was read.
  if (grounded.action === "record_absence") {
    const span = SAID_DAYS.exec(grounded.utterance ?? "");
    if (span && resolveTemporal(span[1]!, { timezone: env.timezone, now: env.now })) grounded.parameters.when = span[1]!.trim().toLowerCase();
  }

  // A plan named for a time of day ("movie night", "dinner party") on a bare
  // day is that time of that day, as `readPlan` reads it from the words. A
  // real model (Anthropic, 21 Oct 2026) named "Friday this week" alone, so the
  // movie night had no time and stayed prepared instead of going on the calendar.
  if (grounded.action === "plan_event" && typeof grounded.parameters.what === "string") {
    const part = partOfDayFor(grounded.parameters.what);
    for (const key of ["window", "when"] as const) {
      const phrase = grounded.parameters[key];
      if (!part || typeof phrase !== "string" || !phrase.trim()) continue;
      if (resolveTemporal(phrase, { timezone: env.timezone, now: env.now })?.precision !== "day") continue;
      const timed = withPartOfDay(phrase.trim(), part);
      if (resolveTemporal(timed, { timezone: env.timezone, now: env.now })?.precision === "part_of_day") grounded.parameters[key] = timed;
    }
  }

  // --- Dates (§7): the phrase is the model's, the day is ours -------------
  for (const key of DATE_KEYS) {
    let phrase = grounded.parameters[key];
    if (typeof phrase !== "string" || !phrase.trim()) continue;
    // Only for something to be done, where "कल" can only be tomorrow.
    if (key === "when" && NEEDS_ONE_DAY.has(grounded.action)) {
      const english = dayWordInEnglish(phrase);
      if (english) grounded.parameters[key] = phrase = english;
    }
    const resolved = resolveTemporal(phrase as string, { timezone: env.timezone, now: env.now });
    if (resolved) {
      grounded.parameters[`${key}Resolved`] = { date: resolved.date, endDate: resolved.endDate, window: resolved.window, label: resolved.label, precision: resolved.precision };
    } else if (key === "when" && NEEDS_ONE_DAY.has(grounded.action)) {
      return clarify(grounded, "day", `Which day do you mean by "${(phrase as string).trim()}"? For example "tomorrow", "next Friday" or "2 Oct".`, []);
    }
    if (key === "when" && NEEDS_ONE_DAY.has(grounded.action) && resolved?.precision === "range" && !(grounded.action === "record_absence" && namesBothDays(phrase as string))) {
      return clarify(grounded, "day", `Which day ${resolved.label.replace(/\s*\(.*\)$/, "")} do you mean? Give me one day and I will note it.`, []);
    }
  }

  // The time said for a plan ("Saturday at 8") is when it starts, on the day just resolved.
  if (planTime) {
    for (const key of ["windowResolved", "whenResolved"] as const) {
      const day = grounded.parameters[key] as { date: string; precision: string; label: string } | undefined;
      if (!day || day.precision === "range") continue;
      const label = `${day.label.replace(/ (?:morning|afternoon|evening|night|after school|before dinner)$/, "")} at ${formatHourMinute(planTime.time.hour, planTime.time.minute)}`;
      const clock = `${String(planTime.time.hour).padStart(2, "0")}:${String(planTime.time.minute).padStart(2, "0")}`;
      grounded.parameters[key] = { ...day, precision: "part_of_day", window: { from: clock, to: clock }, label };
    }
  }

  // --- People (§6): a mention → one member, or one question ----------------
  // A duty given to nobody ("make groceries responsible for groceries"): ask who, never write it.
  if (grounded.action === "assign_responsibility" && grounded.target.kind !== "member") {
    return clarify(grounded, "member", "Who should look after it?", []);
  }
  if (MEMBER_TARGET.has(grounded.action) && grounded.target.kind === "member") {
    const said = (grounded.target.reference ?? "").trim();
    const given = typeof grounded.parameters.memberId === "string" ? grounded.parameters.memberId : null;
    const known = given ? env.people.find((item) => item.entityType === "member" && item.entityId === given) : null;

    if (known) {
      grounded.parameters.memberName = String(known.attributes.displayName);
      focus.push(memberFocus(known, at));
    } else if (!said) {
      return clarify(grounded, "member", "Who is this about?", []);
    } else if (PERSON_ANAPHOR.test(said)) {
      const person = await personFromReference(said, env);
      if (person.kind === "resolved") {
        grounded = withMember(grounded, person.item);
        focus.push(memberFocus(person.item, at));
      } else {
        return clarify(grounded, "member", person.question, person.candidates);
      }
    } else {
      const resolution = resolvePerson(said, env.people, { viewerMemberId: env.viewerMemberId, consequential: isConsequential(grounded.action) });
      const selected = resolution.selected ? env.people.find((item) => item.entityType === "member" && item.entityId === resolution.selected!.memberId) : null;
      if (selected) {
        grounded = withMember(grounded, selected);
        focus.push(memberFocus(selected, at));
        // Confident enough to go on, not so sure it goes unsaid (§20): the
        // reply leads with "I think you mean Asmi", so a wrong guess is one
        // "no, I meant Manan" away rather than silently acted on.
        const confidence = resolution.candidates.find((candidate) => candidate.entity.memberId === selected.entityId)?.confidence ?? 1;
        if (confidence < CONFIDENT_AT) grounded.parameters = { ...grounded.parameters, groundedConfidence: "medium", groundedFrom: said };
      } else {
        const candidates = resolution.candidates
          .filter((candidate) => candidate.confidence >= 0.5)
          .slice(0, 3)
          .map((candidate) => ({ entityType: "member", entityId: candidate.entity.memberId, label: candidate.entity.displayName, source: "clarification" as const, at }));
        const question =
          resolution.candidates.length === 0
            ? `I do not know anyone called "${said}" in your household. Who did you mean?`
            : resolution.ambiguous && candidates.length > 1
              ? `I found ${candidates.length === 2 ? "two" : String(candidates.length)} possibilities — ${joinOr(candidates.map((candidate) => candidate.label))}. Which did you mean?`
              : (resolution.question ?? `Who did you mean by "${said}"?`);
        return clarify(grounded, "member", question, candidates);
      }
    }
  }

  // --- An amount on its own (Groceries Phase 2): "add 6 more", "make it one litre"
  // is about the thing just discussed, so it is grounded like "that".
  let amountOnly: string | null = null;
  if (GROCERY_LINE_ACTIONS.has(grounded.action)) {
    const said = typeof grounded.parameters.item === "string" ? grounded.parameters.item : Array.isArray(grounded.parameters.items) && grounded.parameters.items.length === 1 ? String(grounded.parameters.items[0]) : null;
    const read = said ? readItemAmount(said) : null;
    if (said && read?.amount && !read.item) {
      amountOnly = said;
      grounded.parameters = { ...grounded.parameters, item: "that" };
      delete grounded.parameters.items;
    }
  }

  // --- "The same milk we bought last week" is milk (integration test IT-CORE-26)
  if (grounded.action === "add_to_list" || grounded.action === "order_items") {
    const tidy = (name: string) => name.replace(/^(?:the\s+)?same\s+(?:one\s+|kind of\s+|type of\s+)?/i, "").replace(/\s+(?:that|which)?\s*(?:we|i|you)\s+(?:bought|got|ordered|had|used)\b.*$/i, "").replace(/\s+(?:as|like)\s+(?:last|before)\b.*$/i, "").trim() || name;
    if (typeof grounded.parameters.item === "string") grounded.parameters = { ...grounded.parameters, item: tidy(grounded.parameters.item) };
    if (Array.isArray(grounded.parameters.items)) grounded.parameters = { ...grounded.parameters, items: (grounded.parameters.items as unknown[]).map((name) => (typeof name === "string" ? tidy(name) : name)) };
  }

  // --- References (§8): "put that on the list" ------------------------------
  if (grounded.action === "add_to_list" || grounded.action === "order_items" || GROCERY_LINE_ACTIONS.has(grounded.action)) {
    const item = typeof grounded.parameters.item === "string" ? grounded.parameters.item : Array.isArray(grounded.parameters.items) && grounded.parameters.items.length === 1 ? String(grounded.parameters.items[0]) : null;
    const anaphor = item ? anaphorOf(item) : null;
    if (anaphor) {
      const resolved = resolveAnaphor(anaphor, await env.references(), { kinds: ["thing", "consumable"], now: env.now });
      if (resolved.kind === "resolved") {
        const labels = resolved.entities.map((entity) => entity.label);
        grounded.parameters = { ...grounded.parameters, referred: item };
        if (labels.length === 1) {
          grounded.parameters.item = labels[0];
          delete grounded.parameters.items;
        } else {
          grounded.parameters.items = labels;
          delete grounded.parameters.item;
        }
        focus.push(...resolved.entities.map((entity) => ({ ...entity, source: "mention" as const, at })));
      } else if (resolved.kind === "ambiguous") {
        return clarify(grounded, "referent", resolved.question, resolved.candidates);
      } else {
        return clarify(grounded, "item", `What should I put on the list? I am not sure what "${item}" refers to.`, []);
      }
    }
  }

  if (amountOnly) {
    if (typeof grounded.parameters.item === "string" && grounded.parameters.item !== "that") {
      grounded.parameters = { ...grounded.parameters, item: `${amountOnly} ${grounded.parameters.item}` };
    } else if (Array.isArray(grounded.parameters.items)) {
      grounded.parameters = { ...grounded.parameters, items: (grounded.parameters.items as string[]).map((name) => `${amountOnly} ${name}`) };
    }
  }

  // --- Which grocery (Groceries Phase 2): "tomatoes" when the household keeps
  // tomatoes and cherry tomatoes is the one it says, but "tomato" with only
  // "cherry tomatoes" and "plum tomatoes" on record is one question.
  if (GROCERY_LINE_ACTIONS.has(grounded.action) && env.groceries) {
    const known = [...(await env.groceries().catch(() => []))];
    const names = typeof grounded.parameters.item === "string" ? [grounded.parameters.item] : Array.isArray(grounded.parameters.items) ? (grounded.parameters.items as string[]) : [];
    const rules = env.rules ? await env.rules().catch(() => []) : [];
    for (const name of names) {
      const read = readItemAmount(name);
      const candidates = groceryCandidates(read.item || name, known);
      // Know before asking (14-069): the household told WonderHome which one these words mean.
      const taught = candidates.length > 1 ? groceryFromRule(read.item || name, candidates, rules) : null;
      if (taught) {
        const named = name.replace(read.item || name, taught.name);
        grounded.parameters =
          typeof grounded.parameters.item === "string"
            ? { ...grounded.parameters, item: named }
            : { ...grounded.parameters, items: (grounded.parameters.items as string[]).map((entry) => (entry === name ? named : entry)) };
        continue;
      }
      if (candidates.length > 1) {
        const options = candidates.slice(0, 4).map((candidate) => ({ entityType: "consumable", entityId: candidate.id, label: candidate.name, source: "clarification" as const, at }));
        return clarify(grounded, "item", `Should I use ${joinOr(candidates.slice(0, 4).map((candidate) => candidate.name.toLowerCase()))}?`, options);
      }
    }
    // A number said with no unit (25-037): 2 milk is 2 L and 2 eggs 2 pcs,
    // but 2000 milk is past anything bought at once — one "Did you mean…?",
    // never a guess. "Yes" takes the amount it names.
    for (const name of names) {
      const read = readItemAmount(name);
      if (!read.amount || read.amount.unit !== null || !read.item) continue;
      const item = findGrocery(read.item, known);
      if (!item) continue;
      const reading = readBareNumber(read.amount.quantity, bareItemOf(item));
      if (reading.kind !== "ask") continue;
      const swap = (value: string) => (value === name ? read.item : value);
      const parameters: Record<string, unknown> = {
        ...grounded.parameters,
        ...(typeof grounded.parameters.item === "string" ? { item: swap(grounded.parameters.item) } : {}),
        ...(Array.isArray(grounded.parameters.items) ? { items: (grounded.parameters.items as string[]).map(swap) } : {}),
        quantityFor: [read.item],
        ...(reading.meant ? { quantityMeant: `${read.amount.more ? "more " : ""}${sayAmount(reading.meant)} ${read.item}` } : {}),
      };
      return clarify({ ...grounded, parameters }, "quantity", reading.question, []);
    }
    // Said in litres, kept in bottles (25-038): whole bottles of a known
    // size go straight on; otherwise one question with practical choices —
    // never a refusal after the fact.
    const switching = grounded.parameters.switchUnit as { itemId?: unknown } | undefined;
    for (const name of names) {
      const read = readItemAmount(name);
      if (!read.amount || read.amount.unit === null || !read.item) continue;
      const item = findGrocery(read.item, known);
      if (!item || switching?.itemId === item.id) continue;
      const across = readAcrossUnits({ quantity: read.amount.quantity, unit: read.amount.unit }, item);
      if (across.kind !== "ask") continue;
      const swap = (value: string) => (value === name ? read.item : value);
      const parameters: Record<string, unknown> = {
        ...grounded.parameters,
        ...(typeof grounded.parameters.item === "string" ? { item: swap(grounded.parameters.item) } : {}),
        ...(Array.isArray(grounded.parameters.items) ? { items: (grounded.parameters.items as string[]).map(swap) } : {}),
        quantityFor: [read.item],
        unitAsk: { itemId: item.id, unit: across.switchTo, said: name },
        choices: across.choices,
      };
      return clarify({ ...grounded, parameters }, "quantity", across.question, []);
    }
  }

  // --- School items (§21): "mark Asmi's worksheet done", "move Manan's science project to Friday"
  let moving = grounded.action === "adjust_schedule";
  if (moving && typeof grounded.parameters.what !== "string" && grounded.target.reference) {
    grounded.parameters.what = grounded.target.reference.replace(/[._-]+/g, " ");
  }
  // "Move it to Friday" is whichever was talked about last, school work or an event: one look at both.
  if (moving && env.events && anaphorOf(String(grounded.parameters.what ?? "")) === "singular" && typeof grounded.parameters.eventId !== "string" && typeof grounded.parameters.schoolItemId !== "string") {
    const resolved = resolveAnaphor("singular", await env.references(), { kinds: ["school_item", ...EVENT_KINDS], now: env.now });
    if (resolved.kind === "ambiguous") return clarify(grounded, "referent", resolved.question, resolved.candidates);
    const meant = resolved.kind === "resolved" ? resolved.entities[0]! : null;
    if (meant?.entityId && EVENT_KINDS.includes(meant.entityType)) grounded.parameters.eventId = meant.entityId;
  }
  if (grounded.action === "complete_school_item" || (grounded.action === "adjust_schedule" && typeof grounded.parameters.what === "string" && typeof grounded.parameters.eventId !== "string" && env.schoolItems)) {
    const school = await schoolItemFor(grounded, env);
    if (school.kind === "clarify") return clarify(grounded, school.awaiting, school.question, school.candidates);
    if (school.kind === "found") {
      if (moving) {
        // "Friday at 5" is a day and a time: the work moves to that day, at that time. A time alone keeps its day.
        const said = dayAndTimeSaid(String(grounded.parameters.to ?? ""), { now: env.now, timezone: env.timezone });
        const name = `**${school.item.title}**`;
        const due = school.item.dueAt ? localMoment(new Date(school.item.dueAt), school.item.dueTimeKnown === false ? "UTC" : env.timezone).dateKey : null;
        const day = said.day ?? (said.clock && due && !said.unread ? resolveTemporal(due, { timezone: env.timezone, now: env.now }) : null);
        if (!day || day.precision === "range") return clarify({ ...grounded, parameters: { ...grounded.parameters, schoolItemId: school.item.id } }, "day", `Which day should ${name} move to?`, []);
        const label = day.label.replace(/ (?:morning|afternoon|evening|night|after school|before dinner)$/, "");
        const time = said.clock ? `${String(said.clock.hour).padStart(2, "0")}:${String(said.clock.minute).padStart(2, "0")}` : null;
        grounded.parameters.toResolved = { date: day.date, endDate: day.date, window: null, precision: "day", label: time ? `${label} at ${formatHourMinute(said.clock!.hour, said.clock!.minute)}` : label };
        if (time) grounded.parameters.toTime = time;
      }
      moving = false;
      grounded = { ...grounded, parameters: { ...grounded.parameters, schoolItemId: school.item.id, title: school.item.title, childName: school.childName, ...(school.item.dueAt ? { dueAt: school.item.dueAt, dueTimeKnown: school.item.dueTimeKnown ?? true, endsAt: school.item.endsAt ?? null } : {}) } };
      focus.push({ entityType: "school_item", entityId: school.item.id, label: school.item.title, source: "mention", at });
    }
  }
  if (moving && env.events) {
    const move = await groundMove(grounded, env);
    if (move.kind !== "grounded") return move;
    grounded = move.intent;
    focus.push(...move.focus);
  }

  // --- Who looks after what: "make Upasana responsible for groceries" -------
  if (grounded.action === "assign_responsibility" && env.duties) {
    const duty = await groundDuty(grounded, env, focus);
    if (duty.kind !== "grounded") return duty;
    grounded = duty.intent;
  }

  // --- A repair (§21): "the washing machine is making that noise again" ------
  if (grounded.action === "raise_service_request") {
    const said = typeof grounded.parameters.asset === "string" ? grounded.parameters.asset.trim() : "";
    const assets = (await env.assets?.()) ?? [];
    let asset: { id: string | null; name: string } | null = null;
    if (!said || anaphorOf(said)) {
      const resolved = resolveAnaphor("singular", await env.references(), { kinds: ["home_asset", "service_request"], now: env.now });
      if (resolved.kind === "resolved") asset = { id: resolved.entities[0]!.entityId, name: resolved.entities[0]!.label };
      else if (resolved.kind === "ambiguous") return clarify(grounded, "referent", resolved.question, resolved.candidates);
      else {
        const candidates = assets.slice(0, 3).map((entry) => ({ entityType: "home_asset", entityId: entry.id, label: entry.name, source: "clarification" as const, at }));
        return clarify(grounded, candidates.length > 0 ? "referent" : "item", candidates.length > 0 ? `Which one needs a look — ${joinOr(candidates.map((candidate) => `the ${candidate.label.toLowerCase()}`))}?` : "What needs a repair?", candidates);
      }
    } else {
      const known = matchName(said, assets);
      asset = known ? { id: known.id, name: known.name } : { id: null, name: said.charAt(0).toUpperCase() + said.slice(1) };
    }
    grounded.parameters = { ...grounded.parameters, assetName: asset.name, ...(asset.id ? { assetId: asset.id } : {}) };
    if (asset.id) focus.push({ entityType: "home_asset", entityId: asset.id, label: asset.name, source: "mention", at });
  }

  // --- Who is coming: read from the person's own words where the reading left them out (a model has no field for them).
  if (grounded.action === "plan_event" && !Array.isArray(grounded.parameters.guests)) {
    const guests = guestsSaid(grounded.utterance ?? "");
    if (guests.length > 0) grounded.parameters.guests = guests;
  }

  // --- "Put it on the calendar" (integration test IT-CORE-25) ----------------
  // A plan named only by a pronoun is what the conversation was about, or a question — never an event called "it".
  if (grounded.action === "plan_event") {
    const what = typeof grounded.parameters.what === "string" ? grounded.parameters.what.trim() : "";
    const pointer = /^(?:it|that|this|them|those|these|the same|one)$/i.test(what) || (!what && !grounded.parameters.window && !grounded.parameters.when);
    if (pointer) {
      const resolved = what ? resolveAnaphor(anaphorOf(what) ?? "singular", await env.references(), { kinds: ["event", "meal", "thing", "school_item"], now: env.now }) : null;
      if (resolved?.kind === "resolved") {
        grounded.parameters = { ...grounded.parameters, what: resolved.entities[0]!.label, referred: what };
      } else if (resolved?.kind === "ambiguous") {
        return clarify(grounded, "referent", resolved.question, resolved.candidates);
      } else {
        return clarify(grounded, "item", "What should I put on the calendar, and when?", []);
      }
    }
  }

  // --- A trip away (2026-12-24, HU-026): "we're going to Lonavala this weekend" is away both days. Any other plan for
  // a loose span ("a picnic this weekend") is on one day of it, which is asked.
  if (grounded.action === "plan_event" && grounded.parameters.protected !== true) {
    const span = (grounded.parameters.windowResolved ?? grounded.parameters.whenResolved) as { precision?: string; date: string; endDate: string } | undefined;
    if (span?.precision === "range" && daysOf(span).length <= LONGEST_TRIP_DAYS && TRIP.test(`${String(grounded.parameters.what ?? "")} ${grounded.utterance ?? ""}`)) {
      grounded.parameters.wholeSpan = true;
    }
  }

  // --- Protected time (§21): "protect Saturday evening for family time" -----
  if (grounded.action === "plan_event" && grounded.parameters.protected === true) {
    const window = grounded.parameters.windowResolved as { precision?: string } | undefined;
    if (!window || window.precision === "range") {
      return clarify(grounded, "day", `Which day should I keep free for ${String(grounded.parameters.what ?? "that")}? For example "Saturday evening".`, []);
    }
  }

  // --- A plan that is a meal (§11): "plan pasta for tonight" ---------------
  // A gathering is an event, whatever it eats: "a dinner party with the
  // Sharmas" has guests and a time, not a recipe (HomeBrain 4.0 §3.9).
  const gathering = (Array.isArray(grounded.parameters.guests) && grounded.parameters.guests.length > 0) || /\b(?:party|night|get-?together|celebration|sleepover|picnic)\b/i.test(String(grounded.parameters.what ?? ""));
  if (grounded.action === "plan_event" && typeof grounded.parameters.what === "string" && !gathering) {
    const meal = await asMeal(grounded.parameters.what, env);
    if (meal) {
      grounded = {
        ...grounded,
        action: "plan_meal",
        target: { kind: "outcome", reference: "meals" },
        parameters: { ...grounded.parameters, ...meal },
      };
    }
  }
  if (grounded.action === "plan_meal") {
    // A meal plan's target is the meals outcome by definition; a model that
    // called it "unspecified" did not leave anything open to ask about.
    if (grounded.target.kind === "unspecified") grounded = { ...grounded, target: { kind: "outcome", reference: "meals" } };
    const day = (grounded.parameters.windowResolved ?? grounded.parameters.whenResolved) as { date?: string; precision?: string; window?: { from: string } | null; label?: string } | undefined;
    const what = String(grounded.parameters.mealName ?? grounded.parameters.what ?? "the meal");
    if (!day?.date || day.precision === "range") {
      return clarify(grounded, "day", `Which day should I plan ${what.toLowerCase()} for?`, []);
    }
    // "Something vegetarian" is a kind of meal, not a dish: which one is the
    // household's to say, from its own recipes — never a dish made up here.
    if (typeof grounded.parameters.diet === "string" && typeof grounded.parameters.mealName !== "string") {
      const recipes = (await env.recipes?.()) ?? [];
      const candidates = recipes.slice(0, 3).map((recipe) => ({ entityType: "recipe", entityId: recipe.id, label: recipe.name, source: "clarification" as const, at }));
      const when = day.label ? day.label.replace(/\s*\(.*\)$/, "") : "then";
      const question = candidates.length > 0
        ? `Which ${grounded.parameters.diet} dish should I plan for ${when}? For example ${joinOr(candidates.map((candidate) => candidate.label))} — or name another.`
        : `Which ${grounded.parameters.diet} dish should I plan for ${when}?`;
      return clarify(grounded, candidates.length > 0 ? "referent" : "item", question, candidates);
    }
    // A recipe id is only ever one of this household's recipes.
    if (typeof grounded.parameters.recipeId === "string") {
      const recipes = (await env.recipes?.()) ?? [];
      if (!recipes.some((recipe) => recipe.id === grounded.parameters.recipeId)) {
        const next = { ...grounded.parameters };
        delete next.recipeId;
        grounded = { ...grounded, parameters: next };
      }
    }
    // No recipe of the household's for it: WonderHome's catalog may have the dish (25-022).
    if (typeof grounded.parameters.recipeId !== "string" && typeof grounded.parameters.catalogSlug !== "string" && typeof grounded.parameters.mealName === "string") {
      const recipes = (await env.recipes?.()) ?? [];
      const own = matchRecipe(grounded.parameters.mealName, recipes);
      if (own) grounded = { ...grounded, parameters: { ...grounded.parameters, recipeId: own.id, mealName: own.name } };
      else {
        const dish = matchCatalogRecipe(grounded.parameters.mealName, (await env.catalogRecipes?.()) ?? []);
        if (dish) grounded = { ...grounded, parameters: { ...grounded.parameters, catalogSlug: dish.slug, mealName: dish.name } };
      }
    }
    if (typeof grounded.parameters.slot !== "string") grounded.parameters.slot = slotFor(day.window?.from ?? null);
    // Whom it is not safe for, worked out afresh every time: never what a model or an earlier dish left here.
    const { allergy: _stale, ...dish } = grounded.parameters;
    const id = (value: unknown) => (typeof value === "string" ? value : null);
    const allergy = await env
      .allergies?.({ name: String(dish.mealName ?? dish.what ?? ""), recipeId: id(dish.recipeId), catalogSlug: id(dish.catalogSlug) })
      // Not read: the executor checks again, and plans nothing it cannot check.
      .catch(() => ({ unread: true as const }));
    grounded = { ...grounded, parameters: { ...dish, ...(allergy ? { allergy } : {}) } };
    focus.push({ entityType: "meal", entityId: null, label: what, source: "mention", at });
  }

  // --- What a meal needs (§11): "make sure we have everything" -------------
  if (grounded.action === "add_to_list" && typeof grounded.parameters.ingredientsOf === "string") {
    const of = grounded.parameters.ingredientsOf.trim();
    let subject: { label: string; mealId: string | null; recipeId: string | null } | null = null;
    if (anaphorOf(of) || /^(?:it|dinner|lunch|breakfast|the meal|tonight'?s dinner)$/i.test(of)) {
      const resolved = resolveAnaphor("singular", await env.references(), { kinds: ["meal"], now: env.now });
      if (resolved.kind === "resolved") {
        // The meal's own ingredients first; the recipe it is named after when the meal carries none.
        const label = resolved.entities[0]!.label;
        subject = { label, mealId: resolved.entities[0]!.entityId, recipeId: matchRecipe(label, (await env.recipes?.()) ?? [])?.id ?? null };
      }
      else if (resolved.kind === "ambiguous") return clarify(grounded, "referent", resolved.question, resolved.candidates);
    } else {
      const recipe = matchRecipe(of, (await env.recipes?.()) ?? []);
      subject = { label: recipe?.name ?? of, mealId: null, recipeId: recipe?.id ?? null };
    }
    if (!subject) {
      return clarify(grounded, "item", 'Everything for which meal? Name it, or tell me what to put on the list.', []);
    }
    const names = subject.mealId || subject.recipeId ? ((await env.ingredients?.({ mealId: subject.mealId, recipeId: subject.recipeId })) ?? []) : [];
    if (names.length === 0) {
      return clarify(
        { ...grounded, parameters: { ...grounded.parameters, forMeal: subject.label } },
        "item",
        `I do not know what goes into ${subject.label.toLowerCase()} — there is no recipe for it on record. What should I put on the list for it?`,
        [],
      );
    }
    const next: Record<string, unknown> = { ...grounded.parameters, items: names, forMeal: subject.label };
    delete next.item;
    delete next.ingredientsOf;
    grounded = { ...grounded, parameters: next };
    focus.push({ entityType: "meal", entityId: subject.mealId, label: subject.label, source: "mention", at });
  }

  // --- How much: never asked (the owner, 2026-11-20, replacing 2026-10-26's
  // "ask how much first"): "add milk" is added at once with the household's
  // own usual step for it, else the catalog pack, else one of the unit's own
  // step (`grocery-actions.ts` `amountFor`); the reply says the amount, with
  // Undo, and "make it 2 litres" changes it. Something already on the list is
  // said with its amount and left as it is.
  if (grounded.action === "add_to_list" && typeof grounded.parameters.forMeal !== "string" && grounded.parameters.keepAsIs !== true && !Array.isArray(grounded.parameters.lines)) {
    const names = typeof grounded.parameters.item === "string" ? [grounded.parameters.item] : Array.isArray(grounded.parameters.items) ? (grounded.parameters.items as unknown[]).filter((name): name is string => typeof name === "string") : [];
    const bare = names.filter((name) => name.trim() && !readItemAmount(name).amount);
    if (bare.length > 0) grounded = { ...grounded, parameters: { ...grounded.parameters, amountChosenFor: bare } };
  }

  // --- A reminder (§10): when, and what "them" was --------------------------
  if (grounded.action === "set_reminder") {
    // A model (or a rule) may leave "while I'm on my way back from office" in
    // what to be reminded of, and no when at all: the when is in there.
    if (typeof grounded.parameters.what === "string") {
      const split = splitTrailingWhen(grounded.parameters.what);
      const hasWhen = typeof grounded.parameters.when === "string" && grounded.parameters.when.trim() !== "";
      if (split) grounded.parameters = { ...grounded.parameters, what: split.what, ...(hasWhen ? {} : { when: split.when }) };
    }
    // "Every day" (HOME-19): its first time and the rule it keeps after, worked out once, as below for a single one.
    const repeats =
      typeof grounded.parameters.repeat === "string"
        ? planRepeat(grounded.parameters.repeat, typeof grounded.parameters.time === "string" ? grounded.parameters.time : null, {
            timezone: env.timezone,
            now: env.now,
            context: typeof grounded.parameters.what === "string" ? grounded.parameters.what : undefined,
          })
        : null;
    if (repeats && !repeats.ok) return clarify(grounded, repeats.slot, repeats.question, []);
    if (repeats) {
      grounded.parameters = {
        ...grounded.parameters,
        when: repeats.date,
        remindAtResolved: { date: repeats.date, day: repeats.words, time: repeats.time, at: repeats.at.toISOString(), ...(repeats.assumedFrom ? { assumedFrom: repeats.assumedFrom } : {}) },
      };
    } else if (typeof grounded.parameters.when !== "string" || !grounded.parameters.when.trim()) {
      // A time with no day is the next one to come: today, or tomorrow once it has gone (2026-11-20).
      if (typeof grounded.parameters.time === "string" && grounded.parameters.time.trim()) {
        const today = reminderMoment("today", String(grounded.parameters.time), { timezone: env.timezone, now: env.now, context: typeof grounded.parameters.what === "string" ? grounded.parameters.what : undefined });
        grounded.parameters = { ...grounded.parameters, when: today.ok || today.slot === "time" ? "today" : "tomorrow" };
      } else {
        return clarify(grounded, "day", "When should I remind you — later today, tomorrow, or another day?", []);
      }
    }
    // The moment it will actually go off, decided here once: a time already
    // gone is one question, never a reminder quietly written for "now" and
    // described as 9am (live, 24 Sep: "today" said at 8:35 pm).
    if (!repeats) {
      const moment = reminderMoment(String(grounded.parameters.when), typeof grounded.parameters.time === "string" ? grounded.parameters.time : null, {
        timezone: env.timezone,
        now: env.now,
        context: typeof grounded.parameters.what === "string" ? grounded.parameters.what : undefined,
      });
      // The question's slot is what it asks for: a time it could not read is asked as a time, with time answers (2026-11-20).
      if (!moment.ok) return clarify(grounded, moment.slot, moment.question, []);
      grounded.parameters = {
        ...grounded.parameters,
        remindAtResolved: { date: moment.date, day: moment.day, time: moment.time, at: moment.at.toISOString(), ...(moment.assumedFrom ? { assumedFrom: moment.assumedFrom } : {}) },
      };
    }
    const what = typeof grounded.parameters.what === "string" ? grounded.parameters.what : "";
    const pointer = /\b(them|those|these|it|that|this)\b/i.exec(what);
    if (pointer) {
      const kind = anaphorOf(pointer[1]!)!;
      const resolved = resolveAnaphor(kind, await env.references(), { kinds: ["thing", "consumable", "meal", "bill", "school_item"], now: env.now });
      if (resolved.kind === "resolved") {
        const labels = resolved.entities.map((entity) => entity.label.toLowerCase());
        grounded.parameters = { ...grounded.parameters, what: what.replace(pointer[0], joinLabels(labels)), referred: pointer[1] };
        focus.push(...resolved.entities.map((entity) => ({ ...entity, source: "mention" as const, at })));
      } else if (resolved.kind === "ambiguous") {
        return clarify(grounded, "referent", resolved.question, resolved.candidates);
      }
      // Nothing to point at: the reminder keeps the household's own words.
    }
  }

  if (grounded.action === "stop_reminder") {
    const found = await reminderToStop(grounded, env);
    if (found.kind === "clarify") return clarify(grounded, "referent", found.question, found.candidates);
    if (found.reminder) {
      grounded.parameters = { ...grounded.parameters, reminderId: found.reminder.id, title: found.reminder.what };
      focus.push({ entityType: "reminder", entityId: found.reminder.id, label: found.reminder.what, source: "mention", at });
    } else delete grounded.parameters.reminderId;
  }

  if (grounded.action === "make_payment") {
    const said = (grounded.target.reference ?? "").trim();
    const anaphor = !said || grounded.target.kind === "unspecified" ? "singular" : anaphorOf(said);
    if (anaphor) {
      const resolved = resolveAnaphor(anaphor, await env.references(), { kinds: ["bill"], now: env.now });
      if (resolved.kind === "resolved" && resolved.entities.length === 1) {
        const bill = resolved.entities[0]!;
        grounded = {
          ...grounded,
          target: { kind: "bill", reference: bill.label },
          parameters: { ...grounded.parameters, billLabel: bill.label, ...(bill.entityId ? { billId: bill.entityId } : {}) },
          // Which bill is no longer the doubt, so the low confidence "pay it"
          // alone earned no longer applies. It is still a proposal: paying
          // needs a person's yes and every finance gate, whatever this says.
          confidence: Math.max(grounded.confidence, 0.8),
        };
        focus.push({ ...bill, source: "mention", at });
      } else if (resolved.kind === "ambiguous") {
        return clarify(grounded, "referent", resolved.question.replace(/^Do you mean/, "Which bill do you mean —").replace(/\?$/, "?"), resolved.candidates);
      }
    } else if (said) {
      // A model given the conversation may resolve "that bill" itself and
      // name it ("electricity"). When that name is exactly one bill already
      // in play — just asked about, proposed, talked about or sent in — it is
      // the same certainty as the reference resolving here, and earns the
      // same treatment: which bill is settled, the payment still waits for
      // a person's yes and every finance gate.
      const state = await env.references();
      const key = billKey(said);
      const named = [...state.clarification, ...state.proposal, ...state.conversation, ...state.homesend].filter(
        (entity, index, all) => entity.entityType === "bill" && billKey(entity.label) === key && all.findIndex((other) => other.entityType === "bill" && (other.entityId ?? other.label) === (entity.entityId ?? entity.label)) === index,
      );
      if (key && named.length === 1) {
        const bill = named[0]!;
        grounded = {
          ...grounded,
          target: { kind: "bill", reference: bill.label },
          parameters: { ...grounded.parameters, billLabel: bill.label, ...(bill.entityId ? { billId: bill.entityId } : {}) },
          confidence: Math.max(grounded.confidence, 0.8),
        };
        focus.push({ ...bill, source: "mention", at });
      }
    }
  }

  // --- A bill paid or priced (11-010): which of the household's bills ------
  // "It" is the bill just talked about; a name is the one bill that has it
  // or is that kind of bill. Two that fit are one question; none is said so.
  if ((grounded.action === "record_bill_payment" || grounded.action === "set_bill_amount") && typeof grounded.parameters.billId !== "string") {
    const said = (grounded.target.reference ?? "").trim();
    const anaphor = !said || grounded.target.kind === "unspecified" ? "singular" : anaphorOf(said);
    const open = (await env.bills?.()) ?? [];
    let bill: { id: string | null; label: string } | null = null;
    if (anaphor) {
      const resolved = resolveAnaphor(anaphor, await env.references(), { kinds: ["bill"], now: env.now });
      if (resolved.kind === "resolved" && resolved.entities.length === 1) bill = { id: resolved.entities[0]!.entityId, label: resolved.entities[0]!.label };
      else if (resolved.kind === "ambiguous") return clarify(grounded, "referent", resolved.question.replace(/^Do you mean/, "Which bill do you mean —"), resolved.candidates);
    } else {
      const fits = matchBill(said, open);
      if (fits.length === 1) bill = { id: fits[0]!.id, label: fits[0]!.name };
      else if (fits.length > 1) {
        const candidates = fits.slice(0, 4).map((entry) => ({ entityType: "bill", entityId: entry.id, label: entry.name, source: "clarification" as const, at }));
        return clarify(grounded, "referent", `Which bill — ${joinOr(candidates.map((candidate) => candidate.label))}?`, candidates);
      }
    }
    if (!bill?.id) {
      const candidates = open.slice(0, 4).map((entry) => ({ entityType: "bill", entityId: entry.id, label: entry.name, source: "clarification" as const, at }));
      const named = said && !anaphor ? `I don't have a bill called "${said}" yet` : "I can't tell which bill";
      return clarify(
        grounded,
        "referent",
        candidates.length > 0 ? `${named} — is it ${joinOr(candidates.map((candidate) => candidate.label))}? Or say "add the ${said || "new"} bill" to start tracking it.` : `${named}. Say "add the ${said || "electricity"} bill" to start tracking it.`,
        candidates,
      );
    }
    grounded = { ...grounded, target: { kind: "bill", reference: bill.label }, parameters: { ...grounded.parameters, billLabel: bill.label, billId: bill.id }, confidence: Math.max(grounded.confidence, 0.85) };
    focus.push({ entityType: "bill", entityId: bill.id, label: bill.label, source: "mention", at });
  }

  return { kind: "grounded", intent: grounded, focus };
}

/** "The Electricity bill", "electricity" and "Electricity Bill" are one name. */
function billKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(?:the|my|our|bill)\b/g, " ").replace(/\s+/g, " ").trim();
}

/** Whether an intent is one grounding has anything to do for. */
export function needsGrounding(intent: HouseholdIntent): boolean {
  // HomeSend grounds what it is told itself — its names through the same resolver, its day in household time.
  return intent.action !== "unknown" && intent.action !== "greet" && intent.action !== "ask_status" && intent.action !== "check_agents" && intent.action !== "find_places" && intent.action !== "open_screen" && intent.action !== "file_with_homesend" && intent.action !== "complete_homesend_item" && intent.action !== "check_homesend_entry" && intent.action !== "fill_homesend_details" && intent.action !== "correct_entry";
}

// ---------------------------------------------------------------------------

type PersonReference =
  | { kind: "resolved"; item: HouseholdContextItem }
  | { kind: "ask"; question: string; candidates: FocusEntity[] };

/**
 * "Him", "her", "the other one" — the person the conversation was just
 * about, or the other of exactly two children.
 */
async function personFromReference(said: string, env: GroundingEnv): Promise<PersonReference> {
  const references = await env.references();
  const at = env.now.toISOString();
  const recentMembers = [...references.clarification, ...references.proposal, ...references.conversation]
    .filter((entity) => entity.entityType === "member" && entity.entityId)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const itemFor = (memberId: string | null) => env.people.find((item) => item.entityType === "member" && item.entityId === memberId) ?? null;

  if (/other/i.test(said)) {
    const last = recentMembers[0] ? itemFor(recentMembers[0].entityId) : null;
    const siblings = env.people.filter((item) => item.entityType === "member" && last && item.entityId !== last.entityId && item.attributes.memberType === last.attributes.memberType);
    if (last && siblings.length === 1) return { kind: "resolved", item: siblings[0]! };
    const candidates = siblings.slice(0, 3).map((item) => memberFocus(item, at));
    return { kind: "ask", question: candidates.length > 1 ? whichOf(candidates).replace(/^Do you mean/, "Who do you mean —") : "Who do you mean by the other one?", candidates };
  }

  const newest = recentMembers[0];
  const sameMoment = recentMembers.filter((entity) => newest && Date.parse(newest.at) - Date.parse(entity.at) <= 30 * 60_000 && entity.entityId !== newest.entityId);
  if (newest && sameMoment.length === 0) {
    const item = itemFor(newest.entityId);
    if (item) return { kind: "resolved", item };
  }
  const candidates = [newest, ...sameMoment].filter((entity): entity is FocusEntity => Boolean(entity)).slice(0, 3);
  return { kind: "ask", question: candidates.length > 1 ? whichOf(candidates).replace(/^Do you mean/, "Who do you mean —") : `Who do you mean by "${said}"?`, candidates };
}

/**
 * Whether "plan X" is a meal: it names a meal of the day ("pasta for
 * dinner") or one of the household's own recipes. Anything else stays a
 * plan on the family calendar — a guess that "a picnic" is dinner would be
 * worse than asking.
 */
async function asMeal(what: string, env: GroundingEnv): Promise<Record<string, unknown> | null> {
  const words = what.toLowerCase();
  const diet = /^(?:something\s+|a\s+|an\s+|some\s+)?(vegetarian|veg|vegan|non-veg|healthy|light|quick|simple)(?:\s+(?:meal|dish|food|dinner|lunch|breakfast))?$/.exec(words.trim());
  if (diet) {
    const slotWord = Object.keys(SLOT_WORDS).find((word) => new RegExp(`\\b${word}\\b`).test(words));
    return { diet: diet[1], ...(slotWord ? { slot: SLOT_WORDS[slotWord] } : {}) };
  }
  const slotWord = Object.keys(SLOT_WORDS).find((word) => new RegExp(`\\b${word}\\b`).test(words));
  const dish = words
    .replace(/\b(?:for|on|at)\s+(?:breakfast|lunch|snacks?|dinner|supper)\b/g, "")
    .replace(/\b(?:breakfast|lunch|snacks?|dinner|supper)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const recipe = dish ? matchRecipe(dish, (await env.recipes?.()) ?? []) : null;
  // A dish the household has no recipe for may still be one WonderHome's catalog has (25-022).
  const fromCatalog = dish && !recipe ? matchCatalogRecipe(dish, (await env.catalogRecipes?.()) ?? []) : null;
  if (!slotWord && !recipe && !fromCatalog) return null;
  const name = recipe?.name ?? fromCatalog?.name ?? (dish ? dish.charAt(0).toUpperCase() + dish.slice(1) : null);
  if (!name) return null;
  return {
    mealName: name,
    ...(recipe ? { recipeId: recipe.id } : {}),
    ...(fromCatalog ? { catalogSlug: fromCatalog.slug } : {}),
    ...(slotWord ? { slot: SLOT_WORDS[slotWord] } : {}),
  };
}

type SchoolLookup =
  | { kind: "found"; item: SchoolItemRef; childName: string | null }
  | { kind: "clarify"; awaiting: Awaiting; question: string; candidates: FocusEntity[] }
  | { kind: "none" };

/**
 * The one open school item a request names: "Asmi's worksheet", "Manan's
 * science project". A child named first narrows it to theirs. One match is
 * the item; several are one question; none is said so — nothing is ever
 * marked done or moved on a guess. An id already on the intent (from an
 * answer to that question) is trusted only if it is one of these items.
 */
async function schoolItemFor(intent: HouseholdIntent, env: GroundingEnv): Promise<SchoolLookup> {
  const items = ((await env.schoolItems?.()) ?? []).filter((entry) => entry.status !== "done" && entry.status !== "cancelled");
  const at = env.now.toISOString();
  const given = typeof intent.parameters.schoolItemId === "string" ? items.find((entry) => entry.id === intent.parameters.schoolItemId) : null;
  const nameOf = (childId: string) => env.people.find((person) => person.entityType === "member" && person.entityId === childId)?.attributes.displayName as string | undefined;
  if (given) return { kind: "found", item: given, childName: nameOf(given.childMemberId) ?? null };

  // "Mark it complete", "move it to Friday": the school work the conversation
  // was just about — asked about, proposed, answered — never a guess (§8).
  const pointedAt = anaphorOf(String((intent.action === "adjust_schedule" ? intent.parameters.what : intent.parameters.title) ?? ""));
  if (pointedAt === "singular") {
    const resolved = resolveAnaphor("singular", await env.references(), { kinds: ["school_item"], now: env.now });
    if (resolved.kind === "ambiguous") return { kind: "clarify", awaiting: "referent", question: resolved.question, candidates: resolved.candidates };
    const meant = resolved.kind === "resolved" && resolved.entities.length === 1 ? items.find((entry) => entry.id === resolved.entities[0]!.entityId) : undefined;
    if (meant) return { kind: "found", item: meant, childName: nameOf(meant.childMemberId) ?? null };
  }

  let childId = typeof intent.parameters.memberId === "string" ? intent.parameters.memberId : null;
  let title = typeof intent.parameters.title === "string" ? intent.parameters.title : "";
  if (intent.action === "adjust_schedule") {
    const said = String(intent.parameters.what ?? "");
    const possessive = /^([A-Za-z]+)'s\s+(.+)$/.exec(said.trim());
    title = possessive ? possessive[2]! : said;
    if (possessive) {
      const resolution = resolvePerson(possessive[1]!, env.people, { viewerMemberId: env.viewerMemberId });
      childId = resolution.selected?.memberId ?? null;
    }
  }
  const wanted = normalWords(title);
  if (wanted.length === 0) return intent.action === "adjust_schedule" ? { kind: "none" } : { kind: "clarify", awaiting: "item", question: "Which piece of school work do you mean?", candidates: [] };
  const theirs = childId ? items.filter((entry) => entry.childMemberId === childId) : items;
  const matches = theirs.filter((entry) => wanted.every((word) => normalWords(entry.title).some((have) => have.startsWith(word) || word.startsWith(have))));
  if (matches.length === 1) return { kind: "found", item: matches[0]!, childName: nameOf(matches[0]!.childMemberId) ?? null };
  const whose = childId ? `${nameOf(childId) ?? "them"}` : null;
  if (matches.length > 1) {
    const candidates = matches.slice(0, 3).map((entry) => ({ entityType: "school_item", entityId: entry.id, label: entry.title, source: "clarification" as const, at }));
    return { kind: "clarify", awaiting: "referent", question: `Which one do you mean — ${joinOr(candidates.map((candidate) => `"${candidate.label}"`))}?`, candidates };
  }
  // A move that names no school work at all is about the calendar, not school.
  if (intent.action === "adjust_schedule") return { kind: "none" };
  const open = theirs.slice(0, 3).map((entry) => ({ entityType: "school_item", entityId: entry.id, label: entry.title, source: "clarification" as const, at }));
  return {
    kind: "clarify",
    awaiting: open.length > 0 ? "referent" : "item",
    question:
      open.length > 0
        ? `I cannot find anything called "${title}" still open${whose ? ` for ${whose}` : ""}. Do you mean ${joinOr(open.map((candidate) => `"${candidate.label}"`))}?`
        : `I cannot find anything called "${title}" still open${whose ? ` for ${whose}` : ""}.`,
    candidates: open,
  };
}

/** How a calendar event is named in what the conversation was about: by an answer, a screen, or a write. */
const EVENT_KINDS: readonly string[] = ["event", "family_event"];

/**
 * A move on the family calendar: the one event meant and its exact new time,
 * so the yes is to what will be written. Several fit → one question; none, or
 * no time → asked; one that cannot be moved from here is said now.
 */
async function groundMove(intent: HouseholdIntent, env: GroundingEnv): Promise<Grounding> {
  const at = env.now.toISOString();
  const events = (await env.events?.()) ?? [];
  const nameOf = (id: string) => (env.people.find((person) => person.entityType === "member" && person.entityId === id)?.attributes.displayName as string | undefined) ?? null;
  const said = String(intent.parameters.what ?? "").trim();
  const given = typeof intent.parameters.eventId === "string" ? events.find((event) => event.id === intent.parameters.eventId) : undefined;
  const bare: HouseholdIntent = { ...intent, parameters: { ...intent.parameters } };
  delete bare.parameters.eventId;
  const pointer = !said || anaphorOf(said) !== null;
  const matches = given ? [given] : pointer ? [] : eventsNamed(said, events, { now: env.now, timezone: env.timezone, nameOf });
  if (matches.length === 0) {
    const question = pointer ? "What should move? Say what it is called on the calendar." : `I can't find "${said}" on the calendar or in school work. What is it called there?`;
    return clarify(bare, "item", question, []);
  }
  if (matches.length > 1) {
    const shown = matches.slice(0, 4);
    const candidates = shown.map((event) => ({ entityType: "event", entityId: event.id, label: eventLabel(event, shown, env.timezone), source: "clarification" as const, at }));
    return clarify(bare, "referent", `Which one should move — ${joinOr(candidates.map((candidate) => candidate.label))}?`, candidates);
  }

  const event = matches[0]!;
  const focus: FocusEntity[] = [{ entityType: "event", entityId: event.id, label: event.title, source: "mention", at }];
  const time = typeof intent.parameters.time === "string" ? intent.parameters.time.trim() : "";
  const to = String(intent.parameters.to ?? intent.parameters.when ?? "").trim();
  const words = time && !to.toLowerCase().includes(time.toLowerCase()) ? `${to} at ${time}`.trim() : to;
  const named: HouseholdIntent = { ...bare, parameters: { ...bare.parameters, eventId: event.id, title: event.title, ...(pointer ? { what: event.title } : {}) } };
  const blocked = moveBlockedBy(event, `${words} ${intent.utterance ?? ""}`);
  if (blocked) return { kind: "settled", intent: named, refused: true, text: blocked, focus };
  const when = newTimeFor(event, words, { now: env.now, timezone: env.timezone });
  if (when.kind === "ask") return clarify(named, "day", when.question, []);
  if (when.kind === "same") return { kind: "settled", intent: named, refused: false, text: `**${event.title}** is already on ${when.at}, so there was nothing to move.`, focus };
  const movedDay = localMoment(new Date(when.startsAt), env.timezone).dateKey;
  return {
    kind: "grounded",
    intent: {
      ...named,
      parameters: {
        ...named.parameters,
        toResolved: { date: movedDay, endDate: movedDay, window: null, precision: "day", label: when.to },
        moveStartsAt: when.startsAt,
        moveEndsAt: when.endsAt,
        moveAllDay: when.allDay,
        movedFromStartsAt: event.startsAt,
        movedFrom: when.from,
        movedTo: when.to,
        // Whoever put it there, or anyone for one nobody owns, may move it — as on the event's own page (RLS decides).
        ...(event.ownerMemberId === null || event.ownerMemberId === env.viewerMemberId ? { ownEvent: true } : {}),
      },
    },
    focus,
  };
}

/** The one responsibility meant, and whether handing it over changes anything. */
async function groundDuty(intent: HouseholdIntent, env: GroundingEnv, focus: FocusEntity[]): Promise<Grounding> {
  const at = env.now.toISOString();
  const duties = (await env.duties?.()) ?? [];
  const said = String(intent.parameters.outcomeKey ?? "").trim();
  const spoken = said.replace(/[._-]+/g, " ").trim();
  const screen = linkTo("/household/responsibilities", "Responsibilities");
  const matches = dutiesNamed(said, duties);
  if (matches.length === 0) {
    return clarify(intent, "item", spoken ? `I can't find "${spoken}" under ${screen}. What is it called there?` : `What should ${String(intent.parameters.memberName ?? "they")} look after? Say its name as ${screen} shows it.`, []);
  }
  if (matches.length > 1) {
    const candidates = matches.slice(0, 4).map((duty) => ({ entityType: "responsibility", entityId: duty.outcomeKey, label: duty.name, source: "clarification" as const, at }));
    return clarify(intent, "referent", `Which one do you mean — ${joinOr(candidates.map((candidate) => candidate.label))}?`, candidates);
  }
  const duty = matches[0]!;
  const member = env.people.find((person) => person.entityType === "member" && person.entityId === intent.parameters.memberId);
  const name = String(intent.parameters.memberName ?? "They");
  const named: HouseholdIntent = { ...intent, parameters: { ...intent.parameters, outcomeKey: duty.outcomeKey, dutyName: duty.name } };
  if (duty.primaryMemberId === intent.parameters.memberId) return { kind: "settled", intent: named, refused: false, text: `**${name}** already looks after **${duty.name}**, so nothing changed.`, focus };
  if (member?.attributes.memberType === "child" && isAdultOnly(duty.outcomeKey)) {
    return { kind: "settled", intent: named, refused: true, text: `**${duty.name}** is for a grown-up to look after, so I haven't given it to ${name}.`, focus };
  }
  const ownerName = duty.primaryMemberId ? env.people.find((person) => person.entityType === "member" && person.entityId === duty.primaryMemberId)?.attributes.displayName : null;
  const parameters: Record<string, unknown> = { ...named.parameters, ownerMemberId: duty.primaryMemberId };
  if (typeof ownerName === "string") parameters.ownerName = ownerName;
  else delete parameters.ownerName;
  return { kind: "grounded", intent: { ...named, parameters }, focus };
}

/**
 * Which of the speaker's own reminders they mean: the one named, the one just
 * set ("stop that reminder"), or the only one there is. Two that fit are asked
 * about, with when each comes; none leaves `reminder` out, and the executor
 * says so. Never somebody else's: `env.reminders` reads only the speaker's.
 */
async function reminderToStop(intent: HouseholdIntent, env: GroundingEnv): Promise<{ kind: "clarify"; question: string; candidates: FocusEntity[] } | { kind: "found"; reminder: OwnReminder | null }> {
  const all = (await env.reminders?.()) ?? [];
  const given = all.find((entry) => entry.id === intent.parameters.reminderId);
  if (given) return { kind: "found", reminder: given };
  const small = new Set(["to", "about", "for", "of", "take", "reminder", "reminders"]);
  const words = (text: string) => normalWords(text).filter((word) => !small.has(word));
  const said = typeof intent.parameters.what === "string" ? intent.parameters.what : "";
  const wanted = words(said).length > 0 ? words(said) : normalWords(said);
  if (wanted.length === 0) {
    const last = resolveAnaphor("singular", await env.references(), { kinds: ["reminder"], now: env.now });
    const meant = last.kind === "resolved" ? all.find((entry) => entry.id === last.entities[0]!.entityId) : undefined;
    if (meant) return { kind: "found", reminder: meant };
  }
  const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)));
  const matches = wanted.length === 0 ? all : all.filter((entry) => wanted.every((word) => normalWords(entry.what).some((have) => same(have, word))));
  if (matches.length <= 1) return { kind: "found", reminder: matches[0] ?? null };
  const at = env.now.toISOString();
  const candidates = matches.slice(0, 4).map((entry) => ({ entityType: "reminder", entityId: entry.id, label: entry.when ? `${entry.what}, ${entry.when}` : entry.what, source: "clarification" as const, at }));
  return { kind: "clarify", question: `Which reminder should I stop: ${joinOr(candidates.map((candidate) => `"${candidate.label}"`))}?`, candidates };
}

function normalWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !["the", "a", "an", "her", "his", "their", "my", "our"].includes(word));
}

/** An appliance by name: exact, or the one whose name contains what was said. */
function matchName(said: string, entries: readonly { id: string; name: string }[]): { id: string; name: string } | null {
  const wanted = normalWords(said).join(" ");
  if (!wanted) return null;
  const exact = entries.find((entry) => normalWords(entry.name).join(" ") === wanted);
  if (exact) return exact;
  const containing = entries.filter((entry) => normalWords(entry.name).join(" ").includes(wanted) || wanted.includes(normalWords(entry.name).join(" ")));
  return containing.length === 1 ? containing[0]! : null;
}

/** A recipe by its name, or by the dish it is named after ("pasta" → "Tomato pasta" when only one fits). */
function matchRecipe(said: string, recipes: readonly { id: string; name: string }[]): { id: string; name: string } | null {
  const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]+/g, "").replace(/^(?:the|a|an|some)\s+/, "").trim();
  const wanted = normal(said);
  if (!wanted) return null;
  const exact = recipes.find((recipe) => normal(recipe.name) === wanted);
  if (exact) return exact;
  const containing = recipes.filter((recipe) => new RegExp(`\\b${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(normal(recipe.name)));
  return containing.length === 1 ? containing[0]! : null;
}

/** The meal of the day a time window points at: evening is dinner. */
function slotFor(from: string | null): "breakfast" | "lunch" | "snack" | "dinner" {
  if (!from) return "dinner";
  const hour = Number(from.slice(0, 2));
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 17) return "snack";
  return "dinner";
}

function joinOr(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

function joinLabels(labels: readonly string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

function withMember(intent: HouseholdIntent, item: HouseholdContextItem): HouseholdIntent {
  const name = String(item.attributes.displayName);
  return {
    ...intent,
    target: { kind: "member", reference: name.toLowerCase() },
    parameters: { ...intent.parameters, memberId: item.entityId, memberName: name },
  };
}

function memberFocus(item: HouseholdContextItem, at: string): FocusEntity {
  return { entityType: "member", entityId: item.entityId, label: String(item.attributes.displayName), source: "mention", at };
}

function clarify(intent: HouseholdIntent, awaiting: Awaiting, question: string, candidates: FocusEntity[]): Grounding {
  return {
    kind: "clarify",
    intent: { ...intent, parameters: { ...intent.parameters, awaiting, ...(candidates.length > 0 ? { candidates } : {}) } },
    question,
    awaiting,
    candidates,
  };
}
