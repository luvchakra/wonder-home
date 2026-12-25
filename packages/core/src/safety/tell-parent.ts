import type { SupabaseClient } from "@supabase/supabase-js";

import { translator } from "../i18n/translate";
import { en } from "../i18n/messages/en";
import { createNotification } from "../notifications/create";
import { decideNotification, type HouseholdEvent } from "../notifications/decide";
import { msg, renderMessage, REMINDER_MESSAGE_VERSION, type NotificationCopy } from "../notifications/message";
import { formatterFor } from "../i18n/format";
import { DEFAULT_PREFERENCES } from "../i18n/preferences";
import { hitRateLimit } from "../security/rate-limit";
import type { Danger } from "./danger";
import type { ToldAtHome } from "./reply";

/**
 * Telling a parent that a child may be in danger (the owner, 2026-12-24: "Tell
 * a parent, and tell the child"). The parent is asked to check in and is never
 * given the child's words; the child is told that it was done.
 *
 * Nobody at home is told when someone at home may be the cause: a family word
 * or a household name in what was said, harm with nobody from outside named, or
 * any of those from this child in the last day (`HOLD`). That hold is a bare
 * counter only the server can read, deleted within two days, and holds no
 * words. If it cannot be read, nobody is told: staying quiet is the safer
 * mistake, and the child has the helplines either way.
 */
const HOLD = "hometalk.home_hold" as const;

type Row = Record<string, unknown>;
export type Parent = { memberId: string; name: string };

export async function tellParents(
  admin: SupabaseClient,
  input: { householdId: string; child: { memberId: string; name: string }; danger: Danger; region: string; now?: Date },
): Promise<ToldAtHome> {
  const now = input.now ?? new Date();
  // About a friend, say: nothing here is about this child, so there is nothing to pass on or hold back.
  if (input.danger.aboutSomeoneElse) return "nobody";
  if (input.danger.homeMayBeCause) {
    await hitRateLimit(admin, HOLD, input.child.memberId);
    return "nobody";
  }
  if (await heldBack(admin, input.child.memberId)) return "nobody";

  const parents = await parentsOf(admin, input.householdId, input.child.memberId);
  const told = await Promise.all(parents.map(async (parent) => ((await alertParent(admin, { ...input, parent, now })) ? parent.name : null)));
  const names = told.filter((name): name is string => name !== null);
  return names.length > 0 ? { names } : "nobody";
}

/** How long after an alert a child's "who did you tell?" is about it. */
const ASKED_WITHIN_MS = 24 * 3_600_000;
/** How long after it words that only sound upset are still taken to be about it. */
export const STILL_ABOUT_IT_MS = 3 * 3_600_000;

/** What was done at home about this child in the last day: who was asked to check in, nobody (held back), or null when nothing happened. */
export async function whoWasTold(admin: SupabaseClient, input: { householdId: string; childMemberId: string; now?: Date; withinMs?: number }): Promise<ToldAtHome> {
  const since = new Date((input.now ?? new Date()).getTime() - (input.withinMs ?? ASKED_WITHIN_MS)).toISOString();
  const [alerts, hold] = await Promise.all([
    admin
      .from("notifications")
      .select("thread_key, recipient_member_id")
      .eq("household_id", input.householdId)
      .like("thread_key", `check-in:${input.childMemberId}:%`)
      .gte("created_at", since)
      .limit(20),
    admin.from("rate_limit_counters").select("hits").eq("bucket", HOLD).eq("subject", input.childMemberId).limit(1),
  ]);
  const ids = [...new Set(((alerts.data ?? []) as { thread_key: string; recipient_member_id: string }[]).filter((row) => !row.thread_key.includes(":medical:")).map((row) => row.recipient_member_id))];
  if (ids.length > 0) {
    const { data } = await admin.from("household_members").select("display_name").eq("household_id", input.householdId).in("id", ids);
    const names = ((data ?? []) as { display_name: string }[]).map((row) => firstName(row.display_name));
    return names.length > 0 ? { names } : null;
  }
  return (hold.data?.length ?? 0) > 0 ? "nobody" : null;
}

/** Something this child said in the last day or so pointed at home. Unreadable counts as yes. */
async function heldBack(admin: SupabaseClient, childMemberId: string): Promise<boolean> {
  const { data, error } = await admin.from("rate_limit_counters").select("hits").eq("bucket", HOLD).eq("subject", childMemberId).limit(1);
  return Boolean(error) || !data || data.length > 0;
}

/** The child's guardians who can sign in and see it; with none on record, the household's adult Admins. */
export async function parentsOf(admin: SupabaseClient, householdId: string, childMemberId: string): Promise<Parent[]> {
  const member = "household_members";
  const [{ data: guardians }, { data: admins }] = await Promise.all([
    admin
      .from("member_guardians")
      .select(`guardian_member_id, ${member}!member_guardians_guardian_member_id_fkey(display_name, member_type, status, profile_id)`)
      .eq("household_id", householdId)
      .eq("child_member_id", childMemberId)
      .limit(5),
    admin.from("household_roles").select(`member_id, ${member}(display_name, member_type, status, profile_id)`).eq("household_id", householdId).in("role", ["head", "administrator"]).limit(10),
  ]);
  const usable = (rows: unknown, idKey: string): Parent[] => {
    const found = new Map<string, Parent>();
    for (const row of (rows ?? []) as Row[]) {
      const joined = row[member] as Row | Row[] | null;
      const person = Array.isArray(joined) ? joined[0] : joined;
      const id = row[idKey] as string;
      if (!person || person.member_type !== "adult" || person.status !== "active" || !person.profile_id || id === childMemberId) continue;
      found.set(id, { memberId: id, name: firstName(String(person.display_name ?? "")) });
    }
    return [...found.values()];
  };
  const own = usable(guardians, "guardian_member_id");
  return own.length > 0 ? own : usable(admins, "member_id");
}

async function alertParent(admin: SupabaseClient, input: { householdId: string; child: { memberId: string; name: string }; parent: Parent; danger: Danger; region: string; now: Date }): Promise<boolean> {
  // One alert an hour for each parent, however many messages the child sends in it.
  const medical = input.danger.kind === "medical";
  // A medical emergency is its own alert, so an earlier check-in this hour never hides it.
  const threadKey = `check-in:${input.child.memberId}:${medical ? "medical:" : ""}${Math.floor(input.now.getTime() / 3_600_000)}`;
  const sent = async () => {
    const { data } = await admin.from("notifications").select("id").eq("household_id", input.householdId).eq("recipient_member_id", input.parent.memberId).eq("thread_key", threadKey).limit(1);
    return (data?.length ?? 0) > 0;
  };
  if (await sent()) return true;

  const copy = parentAlert(firstName(input.child.name), input.region, medical);
  const words = translator("en", en);
  const format = formatterFor(DEFAULT_PREFERENCES);
  const event: HouseholdEvent = {
    threadKey,
    outcomeKey: "check_in",
    kind: "exception",
    aiResolvable: false,
    riskLevel: "high",
    dueAt: null,
    impact: "A child may need a parent now.",
    recommendedAction: { action: "check_in" },
  };
  const decision = decideNotification(event, { candidates: [{ memberId: input.parent.memberId, role: "primary", canAct: true, availability: null }], openThreadKeys: [], now: input.now });
  if (decision.kind !== "notify") return false;
  const created = await createNotification(admin, {
    householdId: input.householdId,
    // Critical: it goes out in quiet hours and on channels turned off for ordinary reminders.
    decision: { ...decision, deliverAt: input.now, factors: { ...decision.factors, riskLevel: "critical" } },
    title: renderMessage(copy.title, words, format),
    body: renderMessage(copy.body, words, format),
    category: "family",
    copy,
    reason: "alert",
  }).catch(() => null);
  // Two of the child's messages can arrive together: the other one's alert counts.
  return created !== null || (await sent());
}

/** What a parent reads: go and check, how, and who to call. Never what the child said. */
export function parentAlert(childName: string, region: string, medical = false): NotificationCopy {
  return {
    v: REMINDER_MESSAGE_VERSION,
    title: msg("reminder.safety.title", { name: childName }),
    body: msg(
      medical ? (region === "IN" ? "reminder.safety.medical" : "reminder.safety.medicalLocal") : region === "IN" ? "reminder.safety.body" : "reminder.safety.bodyLocal",
      { name: childName },
    ),
  };
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}
