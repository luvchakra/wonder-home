import type { SupabaseClient } from "@supabase/supabase-js";

import { listConsumables } from "../../commerce/repository";
import { buildContextItems, type ContextRecords } from "../../context/builders";
import { applyFreshness } from "../../context/freshness";
import { listEvents } from "../../family/repository";
import { findPotentialMatches, needsReconciliation } from "../../context/matching";
import type { ContextDomain, HouseholdContextItem, IncomingFact, MatchResult, MatchVerdict } from "../../context/types";
import { listObligations } from "../../finance/repository";
import { listRecords } from "../../health/records";
import { listActivities } from "../../school/activities";
import { listSchoolItems } from "../../school/repository";
import type { HomeSendChangeDomain } from "../../homesend/items";
import type { Judge } from "../judge";

/**
 * Before HomeSend writes anything, is it already known? (Wave 1 §7, Wave 3 §10)
 *
 * The same matcher HomeTalk uses, over the same domain the confirm form is
 * about to write into, read through the member's own client. What it finds
 * becomes a proposal the person decides on, never a quiet write:
 *
 *   duplicate     — already on record; keep the existing one
 *   update        — newer details for a record on record (a moved date, a
 *                   revised amount): "Update the existing event?"
 *   cancellation  — the content says it is called off: "Cancel it?"
 *   conflict      — the record was changed after this was captured, so the
 *                   record stands unless the person says otherwise
 *
 * Updates and cancellations only exist where the domain has a governed
 * service to perform them and put them back (a bill, a school item);
 * everywhere else a match is a duplicate to confirm or add anyway.
 */

export type HomeSendProposal =
  | { type: "duplicate" }
  /**
   * `clear`: a moved date that plainly is this record — the same name, the
   * same person, nothing else on record like it, only the day changed
   * (14-066, part 3). It is updated in place with Undo, where the household
   * lets HomeSend act on its own (`confirmation.ts`), instead of asking.
   */
  | { type: "update"; changes: HomeSendFieldChange[]; clear?: true }
  | { type: "cancellation" }
  | { type: "conflict" };

export type HomeSendFieldChange = { field: "date" | "amount"; from: string | number | null; to: string | number };

export type HomeSendReconciliation = {
  verdict: MatchVerdict;
  /** What the household is told, naming the record it resembles. */
  message: string;
  /** The existing record's id within its own table. */
  existingId: string;
  existing: { title: string; date: string | null; status: string | null; subjectMemberId: string | null; subjectName: string | null; amountMinor: number | null };
  proposal: HomeSendProposal;
  /** A second record on file would also need a decision (two candidate bills): never applied on its own, only asked. */
  ambiguous?: true;
  /** Who picked the record: the household's model (`judge.ts`), or the rules when no model did. */
  decidedBy?: "model" | "rules";
};

/**
 * The domains a candidate is reconciled in: every change domain but a
 * purchase — a receipt line is a new fact about what was bought, never a
 * second copy of a record (09-009), so there is nothing to reconcile it with.
 */
export type ReconcilableDomain = Exclude<HomeSendChangeDomain, "purchase" | "activity" | "school_exam">;

const DOMAIN_FOR_KIND: Record<ReconcilableDomain, ContextDomain> = {
  bill: "bills",
  school_item: "school",
  activity_item: "school",
  event: "calendar",
  grocery_item: "groceries",
  health_document: "health",
};

/** Domains whose governed services can update or cancel a record, and put it back on undo. */
const REVISABLE: ReadonlySet<ReconcilableDomain> = new Set(["bill", "school_item"]);

export type HomeSendCandidate = {
  kind: ReconcilableDomain;
  title: string;
  /** ISO date: a bill's due date, a school item's due date, a document's date. */
  date?: string | null;
  /** Major units, as typed or extracted — converted to minor units only here, at the comparison. */
  amount?: number | null;
  payee?: string | null;
  subjectMemberId?: string | null;
  /** When the source content was captured, so an older source never overrides a newer record. */
  capturedAt?: string | null;
  /** Whether the content announces a change to something announced before (§10). */
  change?: "new" | "update" | "cancellation";
};

async function readDomain(supabase: SupabaseClient, householdId: string, candidate: HomeSendCandidate): Promise<ContextRecords> {
  switch (candidate.kind) {
    case "bill":
      return { obligations: await listObligations(supabase, householdId) };
    case "school_item": {
      // A school notice about a meeting the family already put on its own
      // calendar is the same meeting (HB-012). The calendar is read as a
      // courtesy: not being able to read it never blocks the school check.
      const [schoolItems, events] = await Promise.all([
        listSchoolItems(supabase, householdId, candidate.subjectMemberId ? { childMemberId: candidate.subjectMemberId } : {}),
        listEvents(supabase, householdId, { from: new Date(Date.now() - 2 * 86_400_000) }).catch(() => []),
      ]);
      return { schoolItems, events };
    }
    case "activity_item":
      return { activities: await listActivities(supabase, householdId) };
    case "event":
      return { events: await listEvents(supabase, householdId, { from: new Date(Date.now() - 2 * 86_400_000) }) };
    case "grocery_item":
      return { consumables: await listConsumables(supabase, householdId) };
    case "health_document":
      return { healthRecords: await listRecords(supabase, householdId, candidate.subjectMemberId ? { memberId: candidate.subjectMemberId, statuses: ["active"] } : { statuses: ["active"] }) };
  }
}

const NOUN: Record<ReconcilableDomain, string> = { bill: "bill", school_item: "one", activity_item: "one", event: "event", grocery_item: "item", health_document: "document" };

/** What to call the record in the question: the school item's own kind ("event", "exam", "homework") when it has one. */
function nounFor(kind: ReconcilableDomain, item: HouseholdContextItem): string {
  const own = item.attributes.kind;
  if (kind === "school_item" && typeof own === "string" && own.trim()) return own.replace(/_/g, " ");
  return NOUN[kind];
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "28 Sep" — the §10 example's own wording. */
export function shortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  return `${Number(match[3])} ${SHORT_MONTHS[Number(match[2]) - 1]}`;
}

function formatAmount(minor: number | null, currency: string | null): string | null {
  if (minor === null) return null;
  return `${(minor / 100).toFixed(2)}${currency ? ` ${currency}` : ""}`;
}

type Existing = HomeSendReconciliation["existing"];

function existingOf(item: HouseholdContextItem, names: ReadonlyMap<string, string>): Existing {
  const attributes = item.attributes;
  const subjectId = item.subjectMemberIds.find((id): id is string => typeof id === "string" && names.has(id));
  return {
    title: typeof attributes.title === "string" ? attributes.title : item.summary,
    date: typeof attributes.date === "string" ? attributes.date : null,
    status: typeof attributes.status === "string" ? attributes.status : null,
    subjectMemberId: subjectId ?? null,
    subjectName: subjectId ? (names.get(subjectId) ?? null) : null,
    amountMinor: typeof attributes.amountMinor === "number" ? attributes.amountMinor : null,
  };
}

/**
 * The decision the person is offered, and the words it is offered in.
 * Pure: the same match always produces the same proposal.
 */
export function proposalFor(
  match: MatchResult,
  candidate: HomeSendCandidate,
  names: ReadonlyMap<string, string> = new Map(),
  /** No other record on file resembles this one closely enough to need a decision. */
  options: { alone?: boolean } = {},
): HomeSendReconciliation | null {
  if (!match.item) return null;
  const existing = existingOf(match.item, names);
  // "Asmi's Science Exhibition" — but never "Kunal's electricity bill": a
  // bill's person is who is responsible for it, not whose it is.
  const personal = candidate.kind === "school_item" || candidate.kind === "health_document";
  const owner = personal && existing.subjectName ? `${existing.subjectName}'s ` : "the ";
  const when = shortDate(existing.date);
  const found = `I found ${owner}existing ${existing.title}${when ? ` for ${when}` : ""}`;
  const revisable = REVISABLE.has(candidate.kind);
  const cancelled = existing.status === "cancelled";

  const sameThing =
    match.verdict !== "no_match" &&
    (match.verdict !== "related_but_different" || !match.reasons.some((reason) => reason === "for a different person" || reason === "a different variety"));
  if (candidate.change === "cancellation" && revisable && !cancelled && sameThing) {
    return {
      verdict: match.verdict,
      existingId: match.item.entityId,
      existing,
      proposal: { type: "cancellation" },
      message: `${found}. This message says it is cancelled. Cancel the existing ` + `${nounFor(candidate.kind, match.item)}?`,
    };
  }

  if (!needsReconciliation(match)) return null;

  if (match.verdict === "contradiction") {
    return {
      verdict: match.verdict,
      existingId: match.item.entityId,
      existing,
      proposal: { type: "conflict" },
      message: `${found}. It was changed after this message was written, so the one on record stands unless you say otherwise.`,
    };
  }

  // A moved date one day away matches as a likely duplicate; when the content
  // itself says something changed, the difference is the point (§10).
  const announcedChange = candidate.change === "update" && (match.verdict === "likely_duplicate" || match.verdict === "exact_match");
  if ((match.verdict === "likely_update" || announcedChange) && revisable && !cancelled) {
    const changes: HomeSendFieldChange[] = [];
    const newDate = candidate.date ? candidate.date.slice(0, 10) : null;
    if (newDate && newDate !== existing.date) changes.push({ field: "date", from: existing.date, to: newDate });
    const newAmount = candidate.amount != null ? Math.round(candidate.amount * 100) : null;
    if (candidate.kind === "bill" && newAmount !== null && newAmount !== existing.amountMinor) changes.push({ field: "amount", from: existing.amountMinor, to: newAmount });
    if (changes.length > 0) {
      const says = changes
        .map((change) => (change.field === "date" ? `it moved to ${shortDate(String(change.to))}` : `the amount is now ${formatAmount(Number(change.to), null)}`))
        .join(" and ");
      const noun = nounFor(candidate.kind, match.item);
      const clear = clearMove(match, candidate, existing, changes, options.alone === true);
      return {
        verdict: match.verdict,
        existingId: match.item.entityId,
        existing,
        proposal: { type: "update", changes, ...(clear ? { clear: true as const } : {}) },
        message: `${found}. This message says ${says}. Update the existing ` + `${noun}?`,
      };
    }
  }

  return {
    verdict: match.verdict,
    existingId: match.item.entityId,
    existing,
    proposal: { type: "duplicate" },
    message: `${found}. ${match.verdict === "related_but_different" ? "It may be a different one" : "This looks like the same one"} — keep the existing one, or add this as new?`,
  };
}

/**
 * Whether a moved date plainly belongs to this record (14-066, part 3): only
 * the day changed, the name is the same, it is for the same
 * person (or for nobody in particular on both sides), and nothing else on
 * record needs a decision. Anything less is still offered, never applied.
 */
export function clearMove(match: MatchResult, candidate: HomeSendCandidate, existing: Existing, changes: readonly HomeSendFieldChange[], alone: boolean): boolean {
  if (!alone || changes.length !== 1 || changes[0]!.field !== "date" || !existing.date) return false;
  if (existing.status === "cancelled" || existing.status === "done" || existing.status === "paid") return false;
  if (!match.reasons.includes("the same name")) return false;
  if (candidate.kind === "school_item") {
    const samePerson = match.reasons.includes("for the same person") || (!candidate.subjectMemberId && !existing.subjectMemberId);
    if (!samePerson) return false;
  }
  return true;
}

/** The strongest existing record this candidate would duplicate, update or cancel, or null when it is genuinely new. */
export async function reconcileHomeSend(
  supabase: SupabaseClient,
  householdId: string,
  candidate: HomeSendCandidate,
  options: {
    timezone: string;
    now?: Date;
    memberNames?: ReadonlyMap<string, string>;
    /**
     * Throw when the records could not be read, instead of answering "nothing
     * on record" — for a caller about to apply something on its own (§12),
     * where an unchecked item must never be taken for a new one.
     */
    strict?: boolean;
    /** The household's model (AI first, plan phase 1): it picks which record on file this is, the rules' pick is the fallback. */
    judge?: Judge | null;
  },
): Promise<HomeSendReconciliation | null> {
  if (!candidate.title.trim()) return null;
  let records: ContextRecords;
  try {
    records = await readDomain(supabase, householdId, candidate);
  } catch (thrown) {
    if (options.strict) throw thrown;
    // Not being able to check is not the same as a duplicate; the write
    // still goes through the domain's own create, which has its own guards.
    return null;
  }
  return options.judge ? judgeAgainstRecords(records, householdId, candidate, { ...options, judge: options.judge }) : reconcileAgainstRecords(records, householdId, candidate, options);
}

/**
 * The decision itself, over records already read: the same function the
 * live path uses after reading the database, and the one the evaluation
 * framework (Wave 5) runs against a golden household's records — so what is
 * measured is what ships.
 */
export function reconcileAgainstRecords(
  records: ContextRecords,
  householdId: string,
  candidate: HomeSendCandidate,
  options: { timezone: string; now?: Date; memberNames?: ReadonlyMap<string, string> },
): HomeSendReconciliation | null {
  if (!candidate.title.trim()) return null;
  const { matches, incoming, items } = matchesFor(records, householdId, candidate, options);
  // A cancellation may name its record less exactly than an update does — the
  // closest same-subject match is still the one to ask about.
  const best = matches.find(needsReconciliation) ?? (candidate.change === "cancellation" ? matches[0] : undefined);
  if (best) {
    // A record is "alone" when no second one would also need a decision: two Annual Days on file are never guessed between.
    const alone = matches.filter(needsReconciliation).length === 1;
    const found = proposalFor(best, candidate, options.memberNames, { alone });
    return found && !alone ? { ...found, ambiguous: true } : found;
  }

  // A school notice for something already on the family calendar ("School
  // meeting" and the "Parent-teacher meeting" the parents put there). The
  // calendar entry's people are whoever attends — a parent, for a meeting
  // about their child — so the person is not compared, only the name and the
  // day. It is offered as "already on record", with one exception: a notice
  // that says it moved, for the child who is on the one entry it can be, moves
  // that entry with Undo (both days stood before: AI tester, 2026-12-25, HS-06).
  // One called off, or moved with no new day, is still settled on the calendar by a person.
  if (candidate.kind === "school_item") {
    const moved = calendarMove(findPotentialMatches({ ...incoming, domain: "calendar", amountMinor: null }, items, { timezone: options.timezone }), candidate, options.memberNames);
    if (moved) return moved;
    const onCalendar = findPotentialMatches({ ...incoming, domain: "calendar", subjectMemberId: null, amountMinor: null }, items, { timezone: options.timezone }).find(
      (match) => match.verdict === "exact_match" || match.verdict === "likely_duplicate",
    );
    if (onCalendar?.item) return calendarDuplicate(onCalendar, candidate, options.memberNames);
  }
  return null;
}

/**
 * "Manan's science project", for Manan, is the "Science project" on his record: whose it is, is compared on its own.
 * A real model titles it with the name, and the move was then offered instead of made (live run, 2026-12-24, HS-53).
 */
function withoutOwner(candidate: HomeSendCandidate, memberNames?: ReadonlyMap<string, string>): string {
  const owner = candidate.subjectMemberId ? memberNames?.get(candidate.subjectMemberId)?.trim().split(/\s+/)[0]?.toLowerCase() : undefined;
  const said = /^(\S+?)['’]s\s+(\S.*)$/.exec(candidate.title.trim());
  return owner && said && said[1]!.toLowerCase() === owner ? said[2]! : candidate.title;
}

function matchesFor(
  records: ContextRecords,
  householdId: string,
  candidate: HomeSendCandidate,
  options: { timezone: string; now?: Date; memberNames?: ReadonlyMap<string, string> },
): { matches: MatchResult[]; incoming: IncomingFact; items: HouseholdContextItem[] } {
  const now = options.now ?? new Date();
  const built = applyFreshness(buildContextItems(records, { householdId, householdName: "", timezone: options.timezone, now, viewerMemberId: "" }), now);
  // A class's exam is compared with what the class has on a day, never with
  // the class itself or its weekly sessions.
  const items = candidate.kind === "activity_item" ? built.filter((item) => item.source?.type === "child_activity_notes") : built;
  const incoming: IncomingFact = {
    domain: DOMAIN_FOR_KIND[candidate.kind],
    title: withoutOwner(candidate, options.memberNames),
    subjectMemberId: candidate.subjectMemberId ?? null,
    date: candidate.date ?? null,
    amountMinor: candidate.amount != null ? Math.round(candidate.amount * 100) : null,
    attributes: { payee: candidate.payee ?? undefined },
    capturedAt: candidate.capturedAt ?? null,
  };

  const matches = findPotentialMatches(incoming, items, { timezone: options.timezone });
  return { matches, incoming, items };
}

/** How many records the model is shown: the rules' closest, in their order. */
const JUDGE_CANDIDATES = 5;

function judgeFacts(match: MatchResult): string {
  const item = match.item!;
  const existing = existingOf(item, new Map());
  const payee = typeof item.attributes.payee === "string" ? item.attributes.payee : null;
  return JSON.stringify({
    title: existing.title,
    date: existing.date,
    amount: existing.amountMinor !== null ? existing.amountMinor / 100 : null,
    payee,
    status: existing.status,
    // The rules' observations, which name no one ("the same name", "for a different person").
    compared: match.reasons,
  });
}

/**
 * The same decision with the household's model first (plan "AI for every
 * decision", phase 1, S3/S4): the rules gather the records on file this could
 * be, the model picks one or none, and `proposalFor` turns the pick into the
 * same proposal the rules would offer. A pick it makes settles the "two bills
 * could match" question: the record is treated as the only one. What stays
 * rules: an exact match on record is never taken for something new, and with
 * no model, a refusal or an unsure answer the rules' reconciliation stands.
 */
export async function judgeAgainstRecords(
  records: ContextRecords,
  householdId: string,
  candidate: HomeSendCandidate,
  options: { timezone: string; now?: Date; memberNames?: ReadonlyMap<string, string>; judge: Judge },
): Promise<HomeSendReconciliation | null> {
  const rules = reconcileAgainstRecords(records, householdId, candidate, options);
  const byRules = rules ? { ...rules, decidedBy: "rules" as const } : null;
  if (!candidate.title.trim()) return byRules;
  const { matches } = matchesFor(records, householdId, candidate, options);
  const shown = matches.filter((match) => match.item && (needsReconciliation(match) || candidate.change === "cancellation")).slice(0, JUDGE_CANDIDATES);
  if (shown.length === 0) return byRules;
  const pick = await options.judge
    .pick({
      decision: "homesend.match",
      ask: `Is the item sent in the same ${NOUN[candidate.kind] === "one" ? "thing" : NOUN[candidate.kind]} as one of the records on file? A newer date or amount for the same one still counts as the same one. Answer none if it is a different one.`,
      subject: JSON.stringify({
        title: candidate.title,
        date: candidate.date ?? null,
        amount: candidate.amount ?? null,
        payee: candidate.payee ?? null,
        says: candidate.change ?? "new",
      }),
      candidates: shown.map((match, index) => ({ label: `C${index + 1}`, facts: judgeFacts(match) })),
      allowNone: true,
    })
    .catch(() => null);
  if (!pick) return byRules;
  if (pick.pick === "none") {
    // An identical record on file is never taken for a new one (a guard, not a judgement).
    return shown.some((match) => match.verdict === "exact_match") ? byRules : null;
  }
  const chosen = shown[Number(pick.pick.slice(1)) - 1];
  const found = chosen ? proposalFor(chosen, candidate, options.memberNames, { alone: true }) : null;
  return found ? { ...found, decidedBy: "model" } : byRules;
}

/** The family calendar's entry a school notice moves to a new day, or null when it isn't plainly one entry for that child. */
function calendarMove(matches: readonly MatchResult[], candidate: HomeSendCandidate, names?: ReadonlyMap<string, string>): HomeSendReconciliation | null {
  const to = candidate.date?.slice(0, 10);
  if (candidate.change !== "update" || !to || !candidate.subjectMemberId) return null;
  const same = matches.filter((match) => match.item?.freshness === "current" && match.reasons.includes("for the same person") && match.verdict !== "related_but_different");
  const only = same.length === 1 ? same[0]! : null;
  // One that repeats or is imported can't be moved from here: the new day is added instead of being refused and lost.
  if (!only?.item || only.verdict === "contradiction" || only.item.attributes?.fixed) return null;
  const existing = existingOf(only.item, names ?? new Map());
  if (!existing.date || existing.date === to || existing.status === "cancelled") return null;
  return {
    verdict: only.verdict,
    existingId: only.item.entityId,
    existing,
    proposal: { type: "update", changes: [{ field: "date", from: existing.date, to }], clear: true },
    message: `I found ${existing.title} on ${shortDate(existing.date)} on the family calendar. This message says it moved to ${shortDate(to)}. Move it?`,
  };
}

function calendarDuplicate(match: MatchResult, candidate: HomeSendCandidate, names: ReadonlyMap<string, string> = new Map()): HomeSendReconciliation {
  const item = match.item!;
  // Whoever attends is not whose it is: never offered as the notice's subject.
  const existing = { ...existingOf(item, names), subjectMemberId: null, subjectName: null };
  const when = shortDate(existing.date);
  const found = `I found ${existing.title}${when ? ` on ${when}` : ""} on the family calendar`;
  const says =
    candidate.change === "cancellation"
      ? "This message says it is cancelled — cancel it on the family calendar, or add this as new?"
      : candidate.change === "update"
        ? "This message says it changed — change it on the family calendar, or add this as new?"
        : "This looks like the same one — keep the existing one, or add this as new?";
  return { verdict: match.verdict, existingId: item.entityId, existing, proposal: { type: "duplicate" }, message: `${found}. ${says}` };
}
