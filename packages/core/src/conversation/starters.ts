import type { ConversationAction } from "./repository";
import { recordPhrase, type ScreenRecord } from "./screen-record";
import { SCREENS, type ScreenKey } from "./screens";
import { UNDOABLE } from "./undo-offer";
import type { HouseholdIntent } from "./intent";

/**
 * What HomeTalk offers to be asked (2026-12-23), one tap each.
 *
 * It used to offer six fixed sentences, three of them about people and a bill
 * from the mockups ("How is Anaya's project coming along?") that no household
 * has. Now each one is worked out from this household's own records and the
 * screen the person came from, and a question is offered only where there is
 * something on record to answer it with. No model is asked.
 *
 * Every sentence is English, the language the engine records in; the label is
 * said in the person's own. Sentences were checked against the live model
 * before being offered (docs/progress/2026-12-23-connected-hometalk.md).
 */

export const STARTER_KEYS = [
  "needs", "tomorrow", "week", "ahead", "outing",
  "billsDue", "billWhen",
  "shopping", "runningLow", "coriander",
  "dinner", "cook",
  "childDue",
  "appointment", "duties", "goOut", "family", "canDo",
  "remindBefore", "clash", "lastBought", "addThis", "planThis", "planDish",
  "undo",
] as const;
export type StarterKey = (typeof STARTER_KEYS)[number];
export type StarterTopic = "ai" | "calendar" | "bills" | "groceries" | "meals" | "school" | "health" | "people" | "places" | "undo";
export type Starter = { key: StarterKey; topic: StarterTopic; utterance: string; /** Fills the label's `{name}`. */ name?: string };

/** What is on record, as far as offering a question goes. Nothing else about the household is needed. */
export type StarterFacts = {
  tomorrow: boolean;
  week: boolean;
  openBills: boolean;
  nextBill: string | null;
  toBuy: boolean;
  groceries: boolean;
  dinnerTonight: boolean;
  /** The first name of a child with school work or a school date ahead. */
  childWithSchool: string | null;
  appointment: boolean;
};

export const NO_FACTS: StarterFacts = {
  tomorrow: false, week: false, openBills: false, nextBill: null, toBuy: false, groceries: false, dinnerTonight: false, childWithSchool: null, appointment: false,
};

/** The WonderHome screen a path belongs to: its own page or one beneath it. */
export function screenOfPath(path: string): ScreenKey | null {
  const bare = path.split(/[?#]/)[0]!;
  const under = SCREENS.filter((screen) => !screen.href.includes("?") && (bare === screen.href || (screen.href !== "/" && bare.startsWith(`${screen.href}/`))));
  return under.sort((a, b) => b.href.length - a.href.length)[0]?.key ?? null;
}

const FIXED: Partial<Record<StarterKey, Omit<Starter, "key">>> = {
  needs: { topic: "ai", utterance: "What needs my attention today?" },
  tomorrow: { topic: "calendar", utterance: "What's on tomorrow?" },
  week: { topic: "calendar", utterance: "What's on this week?" },
  ahead: { topic: "ai", utterance: "What should we plan for in the next two weeks?" },
  outing: { topic: "places", utterance: "Plan a family outing this weekend." },
  billsDue: { topic: "bills", utterance: "Which bills are due this month?" },
  shopping: { topic: "groceries", utterance: "What's on the shopping list?" },
  runningLow: { topic: "groceries", utterance: "What is running low?" },
  coriander: { topic: "groceries", utterance: "Add coriander to the grocery list." },
  dinner: { topic: "meals", utterance: "What's for dinner tonight?" },
  cook: { topic: "meals", utterance: "What can we cook for dinner tomorrow?" },
  appointment: { topic: "health", utterance: "When is my next appointment?" },
  duties: { topic: "people", utterance: "Who looks after what at home?" },
  goOut: { topic: "places", utterance: "Where can we go this weekend?" },
  family: { topic: "people", utterance: "What do you know about us?" },
  canDo: { topic: "ai", utterance: "What can you do?" },
  undo: { topic: "undo", utterance: "Undo" },
};

function fixed(key: StarterKey): Starter {
  return { key, ...FIXED[key]! };
}

const billWhen = (name: string): Starter => ({ key: "billWhen", topic: "bills", utterance: `When is ${recordPhrase({ kind: "bill", label: name })} due?`, name });
const childDue = (name: string): Starter => ({ key: "childDue", topic: "school", utterance: `What does ${name} have coming up at school?`, name });

/** What a screen is asked about, most useful first. A screen left out has nothing of its own to offer. */
function forScreen(screen: ScreenKey, facts: StarterFacts): Starter[] {
  switch (screen) {
    case "calendar":
      return [...(facts.tomorrow ? [fixed("tomorrow")] : []), ...(facts.week ? [fixed("week")] : []), fixed("ahead")];
    case "bills":
      return [...(facts.nextBill ? [billWhen(facts.nextBill)] : []), ...(facts.openBills ? [fixed("billsDue")] : [])];
    case "groceries":
      return [...(facts.toBuy ? [fixed("shopping")] : []), ...(facts.groceries ? [fixed("runningLow")] : [])];
    case "meals":
      return [...(facts.dinnerTonight ? [fixed("dinner")] : []), fixed("cook")];
    case "school":
      return facts.childWithSchool ? [childDue(facts.childWithSchool)] : [];
    case "health":
      return facts.appointment ? [fixed("appointment")] : [];
    case "responsibilities":
      return [fixed("duties")];
    case "places":
      return [fixed("goOut")];
    case "family":
    case "review":
      return [fixed("family")];
    default:
      return [];
  }
}

/**
 * What can be asked about the one record that was open. "This" is sent as
 * said: the screen goes with the turn, so HomeTalk knows it is that record,
 * already on file, and not something new to write down.
 */
export function forRecord(record: ScreenRecord, today: string): Starter[] {
  const phrase = recordPhrase(record);
  const dayBefore = record.date ? shiftDay(record.date, -1) : null;
  // Only a day still to come: a reminder for today or earlier would be asked about, not set.
  const remind: Starter[] =
    dayBefore && dayBefore > today ? [{ key: "remindBefore", topic: record.kind === "bill" ? "bills" : "calendar", utterance: `Remind me about this on ${sayDay(dayBefore)} at 9am.` }] : [];
  switch (record.kind) {
    case "bill":
      return remind;
    case "event":
      return record.date && record.date >= today ? [...remind, { key: "clash", topic: "calendar", utterance: "Does this clash with anything?" }] : [];
    case "consumable":
      return [
        { key: "addThis", topic: "groceries", utterance: `Add ${phrase} to the shopping list.` },
        { key: "lastBought", topic: "groceries", utterance: `When did we last buy ${phrase}?` },
      ];
    case "recipe":
      return [{ key: "planThis", topic: "meals", utterance: `Plan ${phrase} for dinner tomorrow.` }];
  }
}

/** The most offered at once, on an empty conversation. */
export const MOST_STARTERS = 6;

/**
 * `near` is about the screen or record just left, and is offered even in a
 * conversation already under way; `anytime` fills an empty one.
 */
export function startersFor(input: { screen: ScreenKey | null; record: ScreenRecord | null; facts: StarterFacts; today: string }): { near: Starter[]; anytime: Starter[] } {
  const { facts } = input;
  const near = distinct([...(input.record ? forRecord(input.record, input.today) : []), ...(input.screen ? forScreen(input.screen, facts) : [])]).slice(0, 3);
  const general: Starter[] = [
    fixed("needs"),
    ...(facts.tomorrow ? [fixed("tomorrow")] : []),
    ...(facts.nextBill ? [billWhen(facts.nextBill)] : []),
    ...(facts.childWithSchool ? [childDue(facts.childWithSchool)] : []),
    ...(facts.dinnerTonight ? [fixed("dinner")] : []),
    ...(facts.toBuy ? [fixed("shopping")] : []),
    // A home with little on record yet is shown what can be done instead.
    fixed("outing"),
    fixed("coriander"),
    fixed("canDo"),
  ];
  const taken = new Set(near.map((starter) => starter.utterance));
  return { near, anytime: distinct(general.filter((starter) => !taken.has(starter.utterance))).slice(0, MOST_STARTERS - near.length) };
}

/**
 * What is worth one tap after something was done: taking it back, where undo
 * works, and seeing the result where it now belongs. Nothing after a question,
 * a refusal or a plain answer: a chip there would only be noise.
 */
export function nextStepsFor(action: Pick<ConversationAction, "actionType" | "status" | "unchanged"> | null | undefined): Starter[] {
  if (!action || action.status !== "executed" || action.unchanged) return [];
  const undo = UNDOABLE.has(action.actionType as HouseholdIntent["action"]) ? [fixed("undo")] : [];
  const then: Partial<Record<string, StarterKey>> = {
    add_to_list: "shopping",
    remove_from_list: "shopping",
    mark_bought: "shopping",
    add_bill: "billsDue",
    record_bill_payment: "billsDue",
    plan_event: "week",
    record_absence: "week",
  };
  const next = then[action.actionType];
  return [...undo, ...(next ? [fixed(next)] : [])];
}

function distinct(starters: readonly Starter[]): Starter[] {
  return starters.filter((starter, index) => starters.findIndex((other) => other.utterance === starter.utterance) === index);
}

function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}

function sayDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
