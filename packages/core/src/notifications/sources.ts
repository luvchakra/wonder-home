import { sameTitledOnDay } from "../calendar/duplicates";
import { anniversaryIn } from "../calendar/projection";
import { expandSeries, parseRecurrence, type OccurrenceException } from "../calendar/recurrence";
import { nextOpenDueDate } from "../finance/periods";
import { withOwnKeys } from "../household/own-outcome-key";
import type { Formatter } from "../i18n/format";
import { en } from "../i18n/messages/en";
import { translator } from "../i18n/translate";
import { msg, plain, renderCopy, REMINDER_MESSAGE_VERSION, type NotificationCopy, type NotificationMessage } from "./message";
import { DEFAULT_REORDER_LEAD_DAYS, REORDER_LEAD_DAYS } from "../commerce/consumables";
import type { ReminderAnchor, ReminderPriority, TunableCategory } from "./policies";
import { localMoment, shiftDate, atLocal } from "./timing";

/**
 * What a reminder is about (story 23-001).
 *
 * Every reminder starts from a real record — an unpaid bill, a school item
 * still pending, a planned meal, the grocery list, a pet's care, a family
 * plan — and only while that record still needs someone. The moment the bill
 * is paid or the project handed in, its subject disappears, and the reconcile
 * pass resolves whatever reminder was waiting. Nothing here writes; it reads
 * the rows a domain already keeps and says what, if anything, is worth a
 * reminder.
 */

export type ReminderSourceType =
  | "obligation"
  | "school_item"
  | "school_day"
  | "meal"
  | "grocery_list"
  | "pet_care_need"
  | "home_asset"
  | "family_event";

/** The source types the reconcile pass owns. Health, approvals and HomeTalk reminders keep their own writers. */
export const RECONCILED_SOURCE_TYPES: readonly ReminderSourceType[] = [
  "obligation",
  "school_item",
  "school_day",
  "meal",
  "grocery_list",
  "pet_care_need",
  "home_asset",
  "family_event",
];

export type ReminderText = {
  /** The stored English — the record, and what a reader with no message sees. */
  title: string;
  body: string;
  priority: ReminderPriority;
  /** What it says as a key and typed values, so each recipient reads it in their own language (story 22-006). */
  copy: NotificationCopy;
};

export type ReminderSubject = {
  category: TunableCategory;
  sourceType: ReminderSourceType;
  sourceId: string | null;
  /** One open reminder per recipient per thread; the thread is the dedupe key. */
  threadKey: string;
  anchor: ReminderAnchor;
  /** Past this, the reminder stops being worth showing. */
  expiresAt: Date;
  /** People named on the record itself, most responsible first. */
  owners: readonly string[];
  /** People invited to it who have not declined: each is told, as well as its owner (HOME-30). */
  invited?: readonly string[];
  /** Responsibilities whose owners come next when the record names nobody. */
  outcomeKeys: readonly string[];
  /** Whose child this concerns, so their guardians can be asked. */
  childMemberId?: string;
  /** Someone this is never told to: nobody is reminded of their own birthday. */
  notFor?: string;
  /** Set for one date of something that repeats: the moment that date starts. */
  occurrenceAt?: Date;
  /** Too old to be told now: a reminder already open about it stays, and a new one is never made. */
  onlyIfOpen?: boolean;
  action: { action: string; target?: string };
  /** The records a grouped reminder stands for (story 23-008), kept so acting on it reaches each one. */
  items?: readonly string[];
  /** The words for one stage of the policy, in the household's formats. */
  text: (stageKey: string, now: Date) => ReminderText;
};

export type SourceContext = {
  timeZone: string;
  /** English, in the household's region: the formatter the stored record is written with. */
  format: Formatter;
  now: Date;
};

const ENGLISH = translator("en", en);

/** A reminder's words: the message, and the stored English rendered from it, so the two never disagree. */
export function reminderText(title: NotificationMessage, body: NotificationMessage, priority: ReminderPriority, format: Formatter): ReminderText {
  const copy: NotificationCopy = { v: REMINDER_MESSAGE_VERSION, title, body };
  return { ...renderCopy(copy, ENGLISH, format), priority, copy };
}

/**
 * A HomeSend entry still Checking reminds as usual (decision 3, the owner,
 * 2026-11-14), its words marked "not yet confirmed"; money ones also say
 * "check before paying". The title stays the record's own name.
 */
export function notYetConfirmed(subject: ReminderSubject | null, money: boolean, format: Formatter): ReminderSubject | null {
  if (!subject) return null;
  return {
    ...subject,
    text: (stageKey, now) => {
      const base = subject.text(stageKey, now);
      const body = msg(money ? "reminder.checking.money" : "reminder.checking.body", { body: { msg: base.copy.body } });
      return reminderText(base.copy.title, body, base.priority, format);
    },
  };
}

const endOfLocalDay = (dateKey: string, timeZone: string) => atLocal(shiftDate(dateKey, 1), 0, timeZone);

const OPEN_BILL = new Set(["expected", "received", "scheduled", "overdue"]);

export type BillRow = {
  id: string;
  name: string;
  payee: string | null;
  amount_minor: number | null;
  currency: string | null;
  due_on: string | null;
  /** The day of the month it falls on, when a short month has it earlier. */
  due_day?: number | null;
  status: string;
  responsible_member_id: string | null;
  recurrence?: string | null;
};

/** What is on record for a repeating bill's later months: the ones already paid or skipped, and amounts given ahead, by "2026-11". */
export type BillMonths = {
  closed: ReadonlySet<string>;
  given: ReadonlyMap<string, { amountMinor: number; currency: string }>;
};

/**
 * How long after its due day an unpaid bill may still get a new reminder. One
 * already on somebody's list stays until the bill is settled; past this no new
 * one is made, so a bill months old never comes back as news.
 */
export const BILL_OVERDUE_DAYS = 7;
/** How far ahead a bill is looked at: the earliest reminder a person can choose is a week before. */
export const BILL_AHEAD_DAYS = 8;
/** Money is never cleared for time passing alone, only when the record shows it settled: this only bounds a forgotten row. */
const BILL_KEPT_DAYS = 366;

/**
 * The due date a bill is reminded about. The bill's own, until it is
 * `BILL_OVERDUE_DAYS` past; then, for one that repeats, its next date once
 * that is near: the bill moves on only when somebody marks it paid, so a month
 * nobody marked used to silence every month after it. Months already paid
 * ahead or skipped are passed over. In between, and for a one-off long past,
 * `onlyIfOpen`: the reminder already there stays, and none is made.
 */
export function billDueToRemind(row: Pick<BillRow, "due_on" | "due_day" | "recurrence">, today: string, closed: ReadonlySet<string> = new Set()): { dueOn: string; onlyIfOpen: boolean } | null {
  if (!row.due_on) return null;
  const from = shiftDate(today, -BILL_OVERDUE_DAYS);
  if (row.due_on >= from) return { dueOn: row.due_on, onlyIfOpen: false };
  let last = row.due_on;
  for (let guard = 0; guard < 120; guard += 1) {
    const next = nextOpenDueDate(last, row.recurrence ?? null, closed, row.due_day);
    if (!next || next > shiftDate(today, BILL_AHEAD_DAYS)) return { dueOn: last, onlyIfOpen: true };
    if (next >= from) return { dueOn: next, onlyIfOpen: false };
    last = next;
  }
  return null;
}

export function billSubject(row: BillRow, context: SourceContext, months?: BillMonths): ReminderSubject | null {
  if (!row.due_on || !OPEN_BILL.has(row.status)) return null;
  const today = localMoment(context.now, context.timeZone).dateKey;
  const period = billDueToRemind(row, today, months?.closed);
  if (!period) return null;
  const { dueOn, onlyIfOpen } = period;
  // An earlier month is still open. This month's amount is only what someone gave for it, never the old month's.
  const earlier = dueOn !== row.due_on ? row.due_on : null;
  const given = earlier ? months?.given.get(dueOn.slice(0, 7)) : undefined;
  const amountMinor = earlier ? (given?.amountMinor ?? null) : row.amount_minor;
  const currency = earlier ? (given?.currency ?? null) : row.currency;
  const amount = amountMinor !== null && currency ? { money: amountMinor / 100, currency } : null;
  return {
    category: "bills",
    sourceType: "obligation",
    sourceId: row.id,
    // One thread per due date: a recurring bill paid this month starts next
    // month's reminders afresh rather than inheriting this month's dismissals.
    // While an earlier month is open the thread names it too, so settling that one says what is still left.
    threadKey: earlier ? `bill:${row.id}:${dueOn}:after:${earlier}` : `bill:${row.id}:${dueOn}`,
    anchor: { kind: "day", date: dueOn },
    expiresAt: endOfLocalDay(shiftDate(dueOn, BILL_KEPT_DAYS), context.timeZone),
    ...(onlyIfOpen ? { onlyIfOpen } : {}),
    owners: row.responsible_member_id ? [row.responsible_member_id] : [],
    outcomeKeys: ["finance.bills_paid", "bills.paid"],
    action: { action: "pay_bill", target: row.id },
    text: (_stage, now) => {
      const days = daysBetween(localMoment(now, context.timeZone).dateKey, dueOn);
      const when =
        days > 1
          ? msg("reminder.bill.dueIn", { count: days })
          : days < -1
            ? msg("reminder.bill.wasDueOn", { date: { date: dueOn } })
            : msg(days === 1 ? "reminder.bill.dueTomorrow" : days === 0 ? "reminder.bill.dueToday" : "reminder.bill.wasDueYesterday");
      const params = { when: { msg: when }, date: { date: dueOn }, ...(amount ? { amount } : {}) };
      const thisOne =
        days >= 0
          ? msg(amount ? "reminder.bill.bodyAmount" : "reminder.bill.body", params)
          : msg(amount ? "reminder.bill.unpaidAmount" : "reminder.bill.unpaid", params);
      const body = earlier ? msg("reminder.bill.earlierUnpaid", { body: { msg: thisOne }, date: { date: earlier } }) : thisOne;
      return reminderText(plain(row.name), body, days <= 0 ? "high" : "medium", context.format);
    },
  };
}

const OPEN_SCHOOL = new Set(["pending", "in_progress"]);
const SCHOOL_KINDS = new Set(["homework", "worksheet", "exam", "project", "event"]);

export type SchoolItemRow = {
  id: string;
  child_member_id: string;
  kind: string;
  title: string;
  due_at: string | null;
  due_time_known: boolean;
  status: string;
  /** The child's part of their own responsibilities' keys (`household/own-outcome-key.ts`). */
  own_slug?: string | null;
};

/** A child's name as the reminder says it: their own name, or "Your child" in the reader's language when the record has none. */
function childWords(childName: string | null): NotificationMessage {
  return childName ? plain(childName) : msg("reminder.yourChild");
}

export function schoolSubject(row: SchoolItemRow, childName: string | null, context: SourceContext): ReminderSubject | null {
  if (!row.due_at || !OPEN_SCHOOL.has(row.status) || !SCHOOL_KINDS.has(row.kind)) return null;
  const dueAt = new Date(row.due_at);
  // An all-day item is stored at midnight UTC and names only its day.
  const anchor: ReminderAnchor = row.due_time_known
    ? { kind: "moment", at: dueAt }
    : { kind: "day", date: row.due_at.slice(0, 10) };
  const dueDay = anchor.kind === "day" ? anchor.date : localMoment(dueAt, context.timeZone).dateKey;
  const kind = msg(`reminder.school.kind.${row.kind}` as NotificationMessage["key"]);
  const time = row.due_time_known ? { time: dueAt.toISOString() } : null;

  return {
    category: "school",
    sourceType: "school_item",
    sourceId: row.id,
    threadKey: `school:${row.id}`,
    anchor,
    expiresAt: anchor.kind === "moment" ? dueAt : endOfLocalDay(dueDay, context.timeZone),
    owners: [],
    // Homework is whoever sees it done; anything to take in is whoever packs the bag.
    // This child's own entry comes before the one for every child (02-012).
    outcomeKeys: withOwnKeys(
      row.kind === "homework" || row.kind === "worksheet" ? ["school.homework_done", "kids.school_bag"] : ["kids.school_bag", "school.homework_done"],
      row.own_slug,
    ),
    childMemberId: row.child_member_id,
    action: { action: "complete_school_item", target: row.id },
    text: (stage) => {
      const tomorrow = stage === "tonight";
      const happens = row.kind === "exam" || row.kind === "event";
      const key = happens
        ? tomorrow ? (time ? "reminder.isTomorrowAt" : "reminder.isTomorrow") : time ? "reminder.isTodayAt" : "reminder.isToday"
        : tomorrow ? (time ? "reminder.dueTomorrowBy" : "reminder.dueTomorrow") : time ? "reminder.dueTodayBy" : "reminder.dueToday";
      return reminderText(
        msg("reminder.school.title", { child: { msg: childWords(childName) }, kind: { msg: kind } }),
        msg(key, { title: row.title, ...(time ? { time } : {}) }),
        // An event is a quiet heads-up the night before and earns its one push on the day
        // (the owner's review, 2026-10-22: "Field trip … is today at 7:30" never reached a phone).
        row.kind === "event" && tomorrow ? "low" : "medium",
        context.format,
      );
    },
  };
}

/** An exam paper (`school_exams` / `school_exam_papers`), as the school row it is reminded like. */
export type ExamPaperRow = { id: string; exam_id: string; subject: string; on_date: string; starts_at: string | null; child_member_id: string; exam_title: string | null; own_slug?: string | null };

/**
 * An exam day reminds like a school exam (2026-11-21: a timetable read from
 * HomeSend becomes exam papers): "<child> — Exam: Mathematics is tomorrow",
 * the night before and on the day, through the school reminder source and its
 * words. It opens the child's exams; there is nothing to tick off.
 */
export function examPaperSubject(row: ExamPaperRow, childName: string | null, context: SourceContext): ReminderSubject | null {
  const title = row.exam_title ? `${row.subject} (${row.exam_title})` : row.subject;
  const school = schoolSubject(
    { id: row.id, child_member_id: row.child_member_id, kind: "exam", title, due_at: `${row.on_date}T00:00:00.000Z`, due_time_known: false, status: "pending", own_slug: row.own_slug },
    childName,
    context,
  );
  if (!school) return null;
  return { ...school, threadKey: `school:exam:${row.id}`, action: { action: "open", target: `/school?child=${row.child_member_id}#exams` } };
}

const OPEN_MEAL = new Set(["planned", "at_risk"]);
/** When there is no recipe to say how long cooking takes, assume this much. */
export const DEFAULT_PREP_MINUTES = 45;

export type MealRow = {
  id: string;
  name: string;
  slot: string;
  ready_by: string;
  status: string;
  cook_member_id: string | null;
  recipe_total_minutes: number | null;
};

const MEAL_SLOTS = new Set(["breakfast", "lunch", "snack", "dinner"]);

export function mealSubject(row: MealRow, context: SourceContext): ReminderSubject | null {
  if (!OPEN_MEAL.has(row.status)) return null;
  const readyBy = new Date(row.ready_by);
  const minutes = row.recipe_total_minutes ?? DEFAULT_PREP_MINUTES;
  const startBy = new Date(readyBy.getTime() - minutes * 60_000);
  const slot: NotificationMessage = MEAL_SLOTS.has(row.slot)
    ? msg(`reminder.meal.slot.${row.slot}` as NotificationMessage["key"])
    : plain(row.slot.charAt(0).toUpperCase() + row.slot.slice(1));

  return {
    category: "meals",
    sourceType: "meal",
    sourceId: row.id,
    threadKey: `meal:${row.id}`,
    anchor: { kind: "moment", at: startBy },
    expiresAt: readyBy,
    owners: row.cook_member_id ? [row.cook_member_id] : [],
    outcomeKeys: [`meals.${row.slot}_ready`, "meals.dinner_ready"],
    action: { action: "view_meal", target: row.id },
    text: () =>
      reminderText(
        msg("reminder.meal.title", { slot: { msg: slot } }),
        row.recipe_total_minutes
          ? msg("reminder.meal.bodyMinutes", { meal: row.name, slot: { msg: slot }, time: { time: readyBy.toISOString() }, minutes: row.recipe_total_minutes })
          : msg("reminder.meal.body", { meal: row.name, slot: { msg: slot }, time: { time: readyBy.toISOString() } }),
        row.slot === "dinner" ? "high" : "medium",
        context.format,
      ),
  };
}

export type StockedRow = {
  name: string;
  category: string;
  low_level: number | null;
  typical_quantity: number | null;
  days_per_unit: number | null;
  evidence_basis: string | null;
  last_purchased_on: string | null;
  last_purchased_quantity: number | null;
  /** What somebody last said is at home, when anybody has. */
  balance: { quantity: number; updated_at: string } | null;
  /** Already on the list to buy: somebody has seen to it. */
  listed: boolean;
};

/**
 * What has just run low (2026-12-24): the household's own count at or under
 * its low mark, or, where nobody has counted, the date its purchases say it
 * runs out. "Just" is today or yesterday, so a thing left low for weeks is
 * said once or twice and not every day, and a full pantry of old zeros says
 * nothing at all.
 */
export function groceriesRunningLow(rows: readonly StockedRow[], context: SourceContext): GroceryNeedRow[] {
  const today = localMoment(context.now, context.timeZone).dateKey;
  const yesterday = shiftDate(today, -1);
  const recent = (day: string) => day === today || day === yesterday;
  const needs: GroceryNeedRow[] = [];
  for (const row of rows) {
    if (row.listed) continue;
    if (row.balance) {
      const low = row.balance.quantity <= 0 || (row.low_level !== null && row.balance.quantity <= row.low_level);
      if (low && recent(localMoment(new Date(row.balance.updated_at), context.timeZone).dateKey)) needs.push({ name: row.name, category: row.category, needed_by: null });
      continue;
    }
    if (row.days_per_unit === null || row.evidence_basis === null || !row.last_purchased_on) continue;
    const runsOut = shiftDate(row.last_purchased_on, Math.round(row.days_per_unit * (row.last_purchased_quantity ?? row.typical_quantity ?? 1)));
    if (recent(shiftDate(runsOut, -(REORDER_LEAD_DAYS[row.category] ?? DEFAULT_REORDER_LEAD_DAYS)))) needs.push({ name: row.name, category: row.category, needed_by: runsOut });
  }
  return needs.sort((a, b) => a.name.localeCompare(b.name));
}

export type GroceryNeedRow = { name: string; needed_by: string | null; category: string };

/**
 * The whole list as one reminder (story 23-006): "Milk, bread and eggs are
 * running low" rather than three interruptions. One per local day, so a list
 * dismissed today can still come back tomorrow.
 */
export function grocerySubject(needs: readonly GroceryNeedRow[], context: SourceContext): ReminderSubject | null {
  if (needs.length === 0) return null;
  const today = localMoment(context.now, context.timeZone).dateKey;
  const names = needs.map((need) => need.name);
  const listed =
    names.length <= 4 ? { list: names } : { msg: msg("reminder.grocery.andMore", { items: names.slice(0, 3).join(", "), count: names.length - 3 }) };
  const urgent = needs.some((need) => need.category === "medical" || (need.needed_by !== null && need.needed_by <= today));

  return {
    category: "groceries",
    sourceType: "grocery_list",
    sourceId: null,
    threadKey: `grocery_list:${today}`,
    anchor: { kind: "day", date: today },
    expiresAt: endOfLocalDay(today, context.timeZone),
    owners: [],
    outcomeKeys: ["groceries.stocked", "groceries.list_updated"],
    action: { action: "view_grocery_list" },
    text: () =>
      reminderText(msg("reminder.grocery.title"), msg("reminder.grocery.low", { items: listed, count: names.length }), urgent ? "medium" : "low", context.format),
  };
}

const PET_KINDS = new Set(["food", "litter", "medication", "vet_visit", "grooming", "exercise"]);
const PET_OUTCOME: Record<string, string> = {
  food: "pets.fed",
  litter: "pets.litter",
  medication: "pets.vet",
  vet_visit: "pets.vet",
  grooming: "pets.walked",
  exercise: "pets.walked",
};

export type PetCareRow = {
  id: string;
  kind: string;
  due_on: string | null;
  last_done_on: string | null;
  interval_days: number | null;
  responsible_member_id: string | null;
  created_at?: string;
  pet_name: string;
  /** The pet's part of its own responsibilities' keys (`household/own-outcome-key.ts`). */
  own_slug?: string | null;
};

/** The day this care is next due, only when the record actually says so. */
export function petCareDueOn(row: Pick<PetCareRow, "due_on" | "last_done_on" | "interval_days">): string | null {
  // A one-off need already done on (or after) its date is finished.
  if (row.due_on) return row.last_done_on && row.last_done_on >= row.due_on ? null : row.due_on;
  if (row.last_done_on && row.interval_days) return shiftDate(row.last_done_on, row.interval_days);
  return null;
}

/**
 * The date of this care to remind about: its own, and for care that repeats
 * the next one from today once that has passed. It moves on only when somebody
 * marks it done, so one missed walk used to silence every one after it.
 */
export function petCareToRemind(row: Pick<PetCareRow, "due_on" | "last_done_on" | "interval_days" | "created_at">, today: string): string | null {
  // Never done yet: counted from the day it was added.
  const due = petCareDueOn(row.due_on || row.last_done_on || !row.created_at ? row : { ...row, last_done_on: row.created_at.slice(0, 10) });
  if (!due || due >= today || !row.interval_days) return due;
  return shiftDate(due, Math.ceil(daysBetween(due, today) / row.interval_days) * row.interval_days);
}

export function petSubject(row: PetCareRow, context: SourceContext): ReminderSubject | null {
  const today = localMoment(context.now, context.timeZone).dateKey;
  const due = petCareToRemind(row, today);
  if (!due || !PET_KINDS.has(row.kind)) return null;
  // Overdue care is the Home & Upkeep screen's to show; a reminder is ahead of time.
  if (due < today) return null;

  return {
    category: "pets",
    sourceType: "pet_care_need",
    sourceId: row.id,
    threadKey: `pet_care:${row.id}:${due}`,
    anchor: { kind: "day", date: due },
    expiresAt: endOfLocalDay(due, context.timeZone),
    owners: row.responsible_member_id ? [row.responsible_member_id] : [],
    outcomeKeys: withOwnKeys([PET_OUTCOME[row.kind]!], row.own_slug),
    action: { action: "view_pet_care", target: row.id },
    text: (stage) => {
      const kind = { msg: msg(`reminder.pet.kind.${row.kind}` as NotificationMessage["key"]) };
      return reminderText(
        msg("reminder.pet.title", { pet: row.pet_name, kind }),
        msg(stage === "due_tomorrow" ? "reminder.dueTomorrow" : "reminder.dueToday", { title: kind }),
        row.kind === "medication" ? "high" : "medium",
        context.format,
      );
    },
  };
}

export type HomeAssetRow = {
  id: string;
  name: string;
  service_interval_days: number | null;
  last_serviced_on: string | null;
  warranty_expires_on: string | null;
  amc_expires_on: string | null;
  responsible_member_id: string | null;
  created_at: string;
};

/**
 * An appliance's dates (2026-12-24): its next service, and the end of its
 * warranty and of its service contract. A service already asked for is
 * somebody's already. A service reminder stays until the service is recorded,
 * and none is made for one missed before anybody was told; cover that has
 * ended is news no longer.
 */
export function assetSubjects(row: HomeAssetRow, serviceAsked: boolean, context: SourceContext): ReminderSubject[] {
  const today = localMoment(context.now, context.timeZone).dateKey;
  const base = {
    category: "home" as const,
    sourceType: "home_asset" as const,
    sourceId: row.id,
    owners: row.responsible_member_id ? [row.responsible_member_id] : [],
    outcomeKeys: ["home.maintenance"],
  };
  const subjects: ReminderSubject[] = [];
  const service = row.service_interval_days ? shiftDate(row.last_serviced_on ?? localMoment(new Date(row.created_at), context.timeZone).dateKey, row.service_interval_days) : null;
  if (service && !serviceAsked) {
    const title = msg("reminder.asset.service", { asset: row.name });
    subjects.push({
      ...base,
      threadKey: `home_asset:${row.id}:service:${service}`,
      anchor: { kind: "day", date: service },
      expiresAt: endOfLocalDay(shiftDate(service, 366), context.timeZone),
      ...(service < today ? { onlyIfOpen: true } : {}),
      action: { action: "book_service", target: row.id },
      text: (_stage, now) => {
        const days = daysBetween(localMoment(now, context.timeZone).dateKey, service);
        const params = { title: { msg: title } };
        const body =
          days === 0 ? msg("reminder.dueToday", params) : days === 1 ? msg("reminder.dueTomorrow", params) : msg(days < 0 ? "reminder.wasDueOn" : "reminder.dueOn", { ...params, date: { date: service } });
        return reminderText(title, body, "medium", context.format);
      },
    });
  }
  for (const [kind, endsOn] of [["warranty", row.warranty_expires_on], ["amc", row.amc_expires_on]] as const) {
    if (!endsOn || endsOn < today) continue;
    const title = msg(`reminder.asset.${kind}`, { asset: row.name });
    subjects.push({
      ...base,
      threadKey: `home_asset:${row.id}:${kind}:${endsOn}`,
      anchor: { kind: "day", date: endsOn },
      expiresAt: endOfLocalDay(endsOn, context.timeZone),
      action: { action: "view_asset", target: row.id },
      text: () => reminderText(title, msg("reminder.asset.coverEnds", { cover: { msg: title }, date: { date: endsOn } }), "medium", context.format),
    });
  }
  return subjects;
}

const OPEN_EVENT = new Set(["proposed", "planned", "confirmed"]);
const DAY_EVENTS = new Set(["birthday", "special_occasion"]);

/**
 * Is this school entry the same occasion as a family event that day? (the
 * owner, 2026-10-22: a school notice's "Field trip to Bounce" and the family's
 * "Bounce School Trip" each sent a reminder for the same morning.) The same
 * name, nearly the same, or the same occasion by another name, on the same
 * local day: the calendar event is the record (HomeEvents' one door), so it
 * carries the reminder and the school entry sends none of its own.
 */
export function sameOccasionAsEvent(row: SchoolItemRow, events: readonly FamilyEventRow[], timeZone: string): boolean {
  if (!row.due_at || events.length === 0) return false;
  // An entry with no time is stored at midnight UTC for its own day.
  const date = row.due_time_known ? localMoment(new Date(row.due_at), timeZone).dateKey : row.due_at.slice(0, 10);
  const records = events
    .filter((event) => event.status !== "cancelled")
    .map((event) => ({ sourceId: event.id, title: event.title, start: new Date(event.starts_at) }));
  return sameTitledOnDay(records, { title: row.title, date, timeZone }) !== null;
}

export type FamilyEventRow = {
  /** Set when a Health appointment stands behind it (`health_appointments.family_event_id`), or that could not be read. */
  health_linked?: boolean;
  id: string;
  title: string;
  kind: string;
  starts_at: string;
  status: string;
  owner_member_id: string | null;
  ends_at?: string | null;
  all_day?: boolean | null;
  timezone?: string | null;
  recurrence?: unknown;
  external_id?: string | null;
  visibility?: string | null;
  /** Members on it who have not said no (`event_participants`). */
  invited?: readonly string[];
  /** Set on one date of a repeating event: the local date the rule gives it (`eventsToRemind`). */
  occurrence_date?: string | null;
};

/** Rows the database keeps for a member's birthday or special day. Reminders come from the member's own dates instead (`occasionSubjects`), which return every year. */
const SYNCED_OCCASION = /^member_(birthday|special_occasion):/;

/** How far either side of a repeating event's date a moved occurrence is looked for. */
const MOVED_WITHIN_DAYS = 31;

/**
 * The family events of the next days as reminders see them: a one-off as it
 * is, and a repeating one once for each of its dates in the window, with that
 * date's own changes (moved, renamed, called off). The row itself only holds
 * the first date.
 */
export function eventsToRemind(
  rows: readonly FamilyEventRow[],
  exceptions: ReadonlyMap<string, readonly OccurrenceException[]>,
  context: Pick<SourceContext, "now" | "timeZone">,
  horizonDays = 2,
): FamilyEventRow[] {
  const out: FamilyEventRow[] = [];
  const today = localMoment(context.now, context.timeZone).dateKey;
  const from = atLocal(today, 0, context.timeZone).getTime();
  const to = context.now.getTime() + horizonDays * 86_400_000;
  for (const row of rows) {
    if (SYNCED_OCCASION.test(row.external_id ?? "")) continue;
    const rule = parseRecurrence(row.recurrence);
    if (!rule) {
      out.push(row);
      continue;
    }
    const start = new Date(row.starts_at);
    const occurrences = expandSeries(
      { start, end: row.ends_at ? new Date(row.ends_at) : start, allDay: row.all_day === true, timeZone: row.timezone ?? context.timeZone, rule },
      { from: shiftDate(today, -MOVED_WITHIN_DAYS), to: shiftDate(today, MOVED_WITHIN_DAYS) },
      exceptions.get(row.id) ?? [],
    );
    for (const occurrence of occurrences) {
      const at = occurrence.start.getTime();
      if (at < from || at > to) continue;
      out.push({ ...row, title: occurrence.exception?.title ?? row.title, starts_at: occurrence.start.toISOString(), ends_at: occurrence.end.toISOString(), occurrence_date: occurrence.occurrenceDate });
    }
  }
  return out;
}

export function familySubject(row: FamilyEventRow, context: SourceContext): ReminderSubject | null {
  // The calendar entry of a Health appointment is reminded about by Health. Any other event filed as "Appointment"
  // (a vaccination drive, a bank visit) has nobody else to remind about it (HOME-28).
  if (!OPEN_EVENT.has(row.status) || row.health_linked) return null;
  const startsAt = new Date(row.starts_at);
  const allDay = row.all_day === true || DAY_EVENTS.has(row.kind);
  // An all-day event keeps the day it has in its own zone.
  const day = localMoment(startsAt, (row.all_day && row.timezone) || context.timeZone).dateKey;
  // A whole day has started at midnight and is still news in the morning: it is over when the day is.
  const expiresAt = allDay ? endOfLocalDay(day, context.timeZone) : startsAt;
  if (expiresAt <= context.now) return null;

  return {
    category: "family",
    sourceType: "family_event",
    sourceId: row.id,
    // One thread per date of a repeating event, so dismissing this week's never silences next week's.
    threadKey: row.occurrence_date ? `family_event:${row.id}:${row.occurrence_date}` : `family_event:${row.id}`,
    ...(row.occurrence_date ? { occurrenceAt: startsAt } : {}),
    anchor: allDay ? { kind: "day", date: day } : { kind: "moment", at: startsAt },
    expiresAt,
    owners: row.owner_member_id ? [row.owner_member_id] : [],
    // An event kept private is its owner's alone, whoever is on it.
    invited: row.visibility === "private" ? [] : (row.invited ?? []),
    outcomeKeys: [],
    action: { action: "view_event", target: row.id },
    text: (stage) =>
      reminderText(
        plain(row.title),
        allDay
          ? msg(stage === "tomorrow" ? "reminder.isTomorrow" : "reminder.isToday", { title: row.title })
          : msg(stage === "tomorrow" ? "reminder.family.startsTomorrowAt" : "reminder.family.startsAt", { time: { time: startsAt.toISOString() } }),
        // The day before stays in the app; on the day it earns its one push (the owner's review, 2026-10-22).
        stage === "tomorrow" ? "low" : "medium",
        context.format,
      ),
  };
}

export type OccasionMemberRow = {
  id: string;
  name: string;
  member_type: string;
  date_of_birth: string | null;
  special_occasion_date: string | null;
  special_occasion_label: string | null;
};

/**
 * Birthdays and special days in the next days, from the members' own dates,
 * as the Calendar shows them (`occasionEntries`): every year, on the
 * household's clock. A birthday is told to somebody else, never to the person
 * whose day it is; an adult's special day (an anniversary) is told to them.
 */
export function occasionSubjects(members: readonly OccasionMemberRow[], context: SourceContext, horizonDays = 2): ReminderSubject[] {
  const today = localMoment(context.now, context.timeZone).dateKey;
  const last = shiftDate(today, horizonDays);
  const subjects: ReminderSubject[] = [];
  for (const member of members) {
    for (const kind of ["birthday", "occasion"] as const) {
      const date = kind === "birthday" ? member.date_of_birth : member.special_occasion_date;
      if (!date) continue;
      const on = [...new Set([today.slice(0, 4), last.slice(0, 4)])].map((year) => anniversaryIn(Number(year), date)).find((day) => day >= today && day <= last && day > date);
      if (!on) continue;
      const label = member.special_occasion_label?.trim();
      const title = kind === "birthday" ? msg("reminder.occasion.birthday", { name: member.name }) : label ? plain(label) : msg("reminder.occasion.specialDay", { name: member.name });
      const child = member.member_type === "child";
      subjects.push({
        category: "family",
        sourceType: "family_event",
        // The member the day belongs to: a real record, where the database's copied event may be missing or a year old.
        sourceId: member.id,
        threadKey: `occasion:${kind}:${member.id}:${on}`,
        anchor: { kind: "day", date: on },
        expiresAt: endOfLocalDay(on, context.timeZone),
        owners: kind === "occasion" && member.member_type === "adult" ? [member.id] : [],
        outcomeKeys: [],
        ...(child ? { childMemberId: member.id } : {}),
        ...(kind === "birthday" ? { notFor: member.id } : {}),
        action: { action: "open", target: "/calendar" },
        text: (stage) =>
          reminderText(title, msg(stage === "tomorrow" ? "reminder.isTomorrow" : "reminder.isToday", { title: { msg: title } }), stage === "tomorrow" ? "low" : "medium", context.format),
      });
    }
  }
  return subjects;
}

/**
 * A child's school things due the same day, as one reminder (story 23-008):
 * "Aarav — 3 things for tomorrow" rather than three interruptions. Only for
 * items that would go to the same person anyway; the grouped reminder is as
 * urgent as the most urgent thing in it, so nothing critical is hidden in it.
 */
export function schoolDaySubject(
  items: readonly { row: SchoolItemRow; subject: ReminderSubject }[],
  childName: string | null,
  context: SourceContext,
): ReminderSubject | null {
  if (items.length < 2) return null;
  const sorted = [...items].sort((a, b) => anchorTime(a.subject, context.timeZone) - anchorTime(b.subject, context.timeZone));
  const first = sorted[0]!;
  const day = anchorDay(first.subject, context.timeZone);
  const expiresAt = new Date(Math.max(...sorted.map((item) => item.subject.expiresAt.getTime())));
  const titles = sorted.map(({ row }) => row.title);
  const rank = { high: 2, medium: 1, low: 0 } as const;

  return {
    category: "school",
    sourceType: "school_day",
    // The child the day is about: a real record, and the same for every item.
    sourceId: first.row.child_member_id,
    threadKey: `school_day:${first.row.child_member_id}:${day}`,
    anchor: first.subject.anchor,
    expiresAt,
    owners: [],
    outcomeKeys: first.subject.outcomeKeys,
    childMemberId: first.row.child_member_id,
    action: { action: "view_school_day", target: first.row.child_member_id },
    items: sorted.map(({ row }) => row.id),
    text: (stage, now) => {
      const priority = sorted
        .map(({ subject }) => subject.text(stage, now).priority)
        .reduce((top, next) => (rank[next] > rank[top] ? next : top), "low" as ReminderText["priority"]);
      return reminderText(
        msg(stage === "tonight" ? "reminder.schoolDay.tomorrow" : "reminder.schoolDay.today", { child: { msg: childWords(childName) }, count: sorted.length }),
        msg("reminder.schoolDay.body", { items: { list: titles } }),
        priority,
        context.format,
      );
    },
  };
}

function anchorTime(subject: ReminderSubject, timeZone: string): number {
  return subject.anchor.kind === "moment" ? subject.anchor.at.getTime() : atLocal(subject.anchor.date, 0, timeZone).getTime();
}

function anchorDay(subject: ReminderSubject, timeZone: string): string {
  return subject.anchor.kind === "day" ? subject.anchor.date : localMoment(subject.anchor.at, timeZone).dateKey;
}

function daysBetween(fromDateKey: string, toDateKey: string): number {
  return Math.round((Date.parse(`${toDateKey}T00:00:00Z`) - Date.parse(`${fromDateKey}T00:00:00Z`)) / 86_400_000);
}
