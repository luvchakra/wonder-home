import { after } from "next/server";

import { neverKept } from "@wonderhome/core/api/idempotency";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import type { TurnReply } from "@wonderhome/core/hometalk/contract";
import { translatorFor } from "@wonderhome/core/i18n/translate";
import { preferencesOf } from "@wonderhome/core/i18n/preferences";
import { requireMembership } from "@wonderhome/core/identity/households";
import type { HouseholdMembership } from "@wonderhome/core/identity/schemas";
import { log } from "@wonderhome/core/observability/logger";
import { readDanger, type Danger } from "@wonderhome/core/safety/danger";
import { asksWhoWasTold, safetyReply, soundsStillAboutIt, whoWasToldReply, type ToldAtHome } from "@wonderhome/core/safety/reply";
import { STILL_ABOUT_IT_MS, tellParents, whoWasTold } from "@wonderhome/core/safety/tell-parent";

import type { Supabase } from "@/app/_lib/hometalk-turn";

/** How long the reply waits for a parent's alert. The helplines matter more, so past this they are given without it. */
const ALERT_WAIT_MS = 4_000;

/**
 * The answer to someone who may be in danger, or null when nothing they said
 * says so (04-037). `homeTalkTurn` asks this first, for every channel.
 *
 * Nothing said is kept: no message, no memory, no log line, no stored retry.
 * No model is asked and no allowance or limit is counted, so a household out
 * of either still gets it. For a child, a parent is asked to check in, unless
 * someone at home may be the cause (`safety/tell-parent.ts`).
 */
export async function safetyTurn(supabase: Supabase, householdId: string, said: string, source: string) {
  // Read without names first: most messages end here, having touched nothing.
  const read = readDanger(said);
  if (!read) {
    if (asksWhoWasTold(said)) return afterAnAlert(supabase, householdId, source);
    return soundsStillAboutIt(said) ? afterAnAlert(supabase, householdId, source, STILL_ABOUT_IT_MS) : null;
  }
  const membership = await requireMembership(supabase, householdId);
  const isChild = membership.memberType === "child";
  const { language, region } = preferencesOf(membership.locale, membership.household.timezone);

  const told = isChild ? await tellHome(supabase, membership, said, read, region) : null;
  // Alexa reads English; everywhere else it is the language they used, else the one they chose.
  const t = await translatorFor(source === "alexa" ? "en" : (read.language ?? language));
  const { text, speech } = safetyReply({ danger: read, isChild, region, told, t });
  const reply: TurnReply & { id: string; preview: null; mode: "answer" } = { id: crypto.randomUUID(), text, speech, action: null, preview: null, proposal: "safety", mode: "answer" };
  return neverKept({ reply });
}

/** A child asking who was told, or asking that nobody is, within a day of it, or still sounding upset within hours: said from what was really done. */
async function afterAnAlert(supabase: Supabase, householdId: string, source: string, withinMs?: number) {
  const membership = await requireMembership(supabase, householdId);
  if (membership.memberType !== "child") return null;
  const told = await whoWasTold(adminClientFor(adminGrant.member(membership, "tell a child who was asked to check on them")), { householdId, childMemberId: membership.memberId, withinMs }).catch(() => null);
  if (!told) return null;
  const { language, region } = preferencesOf(membership.locale, membership.household.timezone);
  const { text, speech } = whoWasToldReply({ region, told, t: await translatorFor(source === "alexa" ? "en" : language) });
  const reply: TurnReply & { id: string; preview: null; mode: "answer" } = { id: crypto.randomUUID(), text, speech, action: null, preview: null, proposal: "safety", mode: "answer" };
  return neverKept({ reply });
}

/** Null when it isn't known in time whether anyone was told: the reply then says neither. */
async function tellHome(supabase: Supabase, membership: HouseholdMembership, said: string, read: Danger, region: string): Promise<ToldAtHome> {
  const householdId = membership.household.id;
  const telling = (async () => {
    // "Ramesh hits me" points at home when Ramesh lives there. If the names can't be read, nobody is told.
    const { data, error } = await supabase.from("household_members").select("id, display_name").eq("household_id", householdId).limit(50);
    const others = ((data ?? []) as { id: string; display_name: string }[]).filter((member) => member.id !== membership.memberId).map((member) => member.display_name);
    const danger = { ...(readDanger(said, others) ?? read) };
    if (error) danger.homeMayBeCause = true;
    return tellParents(adminClientFor(adminGrant.member(membership, "ask a parent to check on their child")), {
      householdId,
      child: { memberId: membership.memberId, name: membership.displayName },
      danger,
      region,
    });
  })().catch((thrown: unknown): ToldAtHome => {
    log.error("safety: a parent could not be told", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
    return null;
  });
  // Finished even when the reply does not wait for it.
  after(() => telling);
  return Promise.race([telling, new Promise<ToldAtHome>((resolve) => setTimeout(() => resolve(null), ALERT_WAIT_MS))]);
}
