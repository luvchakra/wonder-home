import type { SupabaseClient } from "@supabase/supabase-js";

import { screenOfPath, startersFor, NO_FACTS, type Starter, type StarterFacts } from "@wonderhome/core/conversation/starters";
import { recordOnPath, sayableLabel, type ScreenRecord, type ScreenRecordRef } from "@wonderhome/core/conversation/screen-record";
import { mayOpenScreen } from "@wonderhome/core/conversation/screens";
import { listEvents } from "@wonderhome/core/family/repository";
import { listObligations } from "@wonderhome/core/finance/repository";
import { isoDateIn } from "@wonderhome/core/context/format";
import type { Translate, TranslationKey } from "@wonderhome/core/i18n/translate";
import { ageBandFor, parseDateOfBirth } from "@wonderhome/core/identity/age";
import type { HouseholdMembership } from "@wonderhome/core/identity/schemas";
import { buildPersonalView } from "@wonderhome/core/identity/views";
import { listSchoolItems } from "@wonderhome/core/school/repository";

/**
 * HomeTalk's one-tap questions for this person, now (2026-12-23): the rows
 * `conversation/starters.ts` chooses from, read in one bounded wave through
 * the person's own session, so what they may not see is never offered.
 */

const DAY = 86_400_000;
const SETTLED = new Set(["paid", "waived", "cancelled"]);

/** What a screen's open record is called, or null when it is not there or not this person's to see. */
export async function readScreenRecord(supabase: SupabaseClient, membership: HouseholdMembership, ref: ScreenRecordRef): Promise<ScreenRecord | null> {
  const householdId = membership.household.id;
  const named = (name: unknown, date: string | null = null): ScreenRecord | null => {
    const label = typeof name === "string" ? sayableLabel(name) : null;
    return label ? { ...ref, label, date } : null;
  };
  switch (ref.kind) {
    case "bill": {
      const { data } = await supabase.from("obligations").select("name, due_on, status").eq("household_id", householdId).eq("id", ref.id).maybeSingle();
      return data ? named(data.name, SETTLED.has(data.status as string) ? null : (data.due_on as string | null)) : null;
    }
    case "event": {
      const { data } = await supabase.from("family_events").select("title, starts_at, status").eq("household_id", householdId).eq("id", ref.id).is("soft_deleted_at", null).maybeSingle();
      return data ? named(data.title, data.status === "cancelled" ? null : isoDateIn(new Date(data.starts_at as string), membership.household.timezone)) : null;
    }
    case "consumable": {
      const { data } = await supabase.from("consumables").select("name").eq("household_id", householdId).eq("id", ref.id).eq("active", true).maybeSingle();
      return data ? named(data.name) : null;
    }
    case "recipe": {
      const { data } = await supabase.from("recipe_catalog").select("name").eq("slug", ref.id).eq("active", true).maybeSingle();
      return data ? named(data.name) : null;
    }
  }
}

async function readFacts(supabase: SupabaseClient, membership: HouseholdMembership, now: Date): Promise<StarterFacts> {
  const householdId = membership.household.id;
  const timezone = membership.household.timezone;
  const view = buildPersonalView(membership, ageBandFor(parseDateOfBirth(membership.dateOfBirth)));
  const may = (screen: Parameters<typeof mayOpenScreen>[0]) => mayOpenScreen(screen, view);
  const today = isoDateIn(now, timezone);
  const tomorrow = isoDateIn(new Date(now.getTime() + DAY), timezone);
  const none = <T,>(): Promise<T[]> => Promise.resolve([]);

  // A read that fails only means its question is not offered.
  const [events, bills, stock, dinner, school, children, appointment] = await Promise.all([
    listEvents(supabase, householdId, { from: now, to: new Date(now.getTime() + 7 * DAY), limit: 20, exams: { timeZone: timezone } }).catch(() => []),
    may("bills") ? listObligations(supabase, householdId, { dueFrom: today, dueTo: isoDateIn(new Date(now.getTime() + 31 * DAY), timezone) }).catch(() => []) : none<never>(),
    may("groceries")
      ? Promise.all([
          supabase.from("consumables").select("id").eq("household_id", householdId).eq("active", true).limit(1),
          supabase.from("shopping_list_entries").select("id").eq("household_id", householdId).eq("state", "to_buy").limit(1),
        ]).then(([tracked, list]) => ({ groceries: (tracked.data?.length ?? 0) > 0, toBuy: (list.data?.length ?? 0) > 0 }))
      : Promise.resolve({ groceries: false, toBuy: false }),
    supabase.from("meals").select("id").eq("household_id", householdId).eq("on_date", today).eq("slot", "dinner").limit(1),
    may("school") ? listSchoolItems(supabase, householdId, { dueFrom: now, dueTo: new Date(now.getTime() + 14 * DAY) }).catch(() => []) : none<never>(),
    supabase.from("household_members").select("id, display_name").eq("household_id", householdId).eq("member_type", "child").eq("status", "active").limit(20),
    supabase.from("health_appointments").select("id").eq("household_id", householdId).gte("starts_at", now.toISOString()).neq("status", "cancelled").limit(1),
  ]);

  const live = events.filter((event) => event.status !== "cancelled");
  const open = bills.filter((bill) => !SETTLED.has(bill.status));
  const names = new Map(((children.data ?? []) as { id: string; display_name: string }[]).map((child) => [child.id, child.display_name.split(/\s+/)[0] ?? child.display_name]));
  const nextSchool = school.find((item) => !item.completedAt && names.has(item.childMemberId));
  return {
    tomorrow: live.some((event) => isoDateIn(event.startsAt, timezone) <= tomorrow && isoDateIn(new Date(event.endsAt.getTime() - 1), timezone) >= tomorrow),
    week: live.length > 0,
    openBills: open.length > 0,
    nextBill: open[0] ? sayableLabel(open[0].name) : null,
    ...stock,
    dinnerTonight: (dinner.data?.length ?? 0) > 0,
    childWithSchool: nextSchool ? names.get(nextSchool.childMemberId)! : null,
    appointment: (appointment.data?.length ?? 0) > 0,
  };
}

/** A starter as the screen shows it: the label in the person's words, the sentence in HomeTalk's. */
export type ShownStarter = { label: string; utterance: string; topic: Starter["topic"] };

export function shownStarters(starters: readonly Starter[], t: Translate): ShownStarter[] {
  return starters.map(({ key, topic, utterance, name }) => ({ label: t(`hometalk.starter.${key}` as TranslationKey, name ? { name } : undefined), utterance, topic }));
}

export type HomeTalkStarters = { about: string | null; near: ShownStarter[]; anytime: ShownStarter[] };

export async function homeTalkStarters(supabase: SupabaseClient, membership: HouseholdMembership, options: { from: string | null; t: Translate; now?: Date }): Promise<HomeTalkStarters> {
  const now = options.now ?? new Date();
  const ref = options.from ? recordOnPath(options.from) : null;
  const [record, facts] = await Promise.all([ref ? readScreenRecord(supabase, membership, ref).catch(() => null) : null, readFacts(supabase, membership, now).catch(() => NO_FACTS)]);
  const { near, anytime } = startersFor({ screen: options.from ? screenOfPath(options.from) : null, record, facts, today: isoDateIn(now, membership.household.timezone) });
  return { about: record?.label ?? null, near: shownStarters(near, options.t), anytime: shownStarters(anytime, options.t) };
}
