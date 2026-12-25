"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { auditChange } from "@wonderhome/core/api/audit";
import { toErrorBody } from "@wonderhome/core/api/errors";
import { forgetLearnedDefaults } from "@wonderhome/core/homebrain/learning/learned-repository";
import { saveConfirmRequested } from "@wonderhome/core/conversation/consent-repository";
import { saveAiWords } from "@wonderhome/core/conversation/reply-words-repository";
import { asAutoAddPercent, AUTO_ADD_PERCENTS } from "@wonderhome/core/homebrain/intake/auto-add";
import { saveAutoAddPercent } from "@wonderhome/core/household/auto-add-repository";
import { saveHealthFilers, saveRecordFirst } from "@wonderhome/core/household/direct-add-repository";
import { APPROVAL_SCOPES, MONEY_HEALTH_MODES, OUTSIDE_SENDER_MODES } from "@wonderhome/core/homebrain/intake/record-first";
import { saveHomeSendTidy } from "@wonderhome/core/household/homesend-tidy-repository";
import { saveNothingWaits } from "@wonderhome/core/household/nothing-waits-repository";
import { RETENTION_WINDOW_CHOICES, saveRetentionWindow } from "@wonderhome/core/privacy/retention-window-repository";
import { createClient } from "@wonderhome/core/db/server";
import { requireHouseholdAdmin } from "@wonderhome/core/identity/households";

import type { ActionState } from "./actions";

/**
 * "Ask before acting on what I say" (HomeBrain 4.0 §3.9, story 14-025): an
 * Admin decides, for the whole household, whether a clear request in
 * HomeTalk is done at once (with an undo) or asked about first.
 */
const schema = z.object({ householdId: z.uuid(), confirm: z.enum(["on", "off"]) });

export async function saveConfirmRequestedAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveConfirmRequested(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, confirm: parsed.data.confirm === "on" });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * "Every reply in the AI's words" (plan "AI for every decision", phase 4): an
 * Admin decides whether HomeTalk's model says every reply, short ones and
 * confirmations included, at the cost of a slower reply. Off by default.
 */
const aiWordsSchema = z.object({ householdId: z.uuid(), on: z.enum(["on", "off"]) });

export async function saveAiWordsAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = aiWordsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveAiWords(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, on: parsed.data.on === "on" });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * How sure HomeSend must be before it adds an entry on its own (the owner,
 * 2026-10-26): an Admin picks the bar from the ones WonderHome offers.
 */
/** "0" is "Set for each kind by WonderHome" (`homebrain/kind-bar.ts`). */
const autoAddSchema = z.object({ householdId: z.uuid(), percent: z.enum(["0", ...AUTO_ADD_PERCENTS.map(String)] as [string, ...string[]]) });

export async function saveAutoAddPercentAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = autoAddSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveAutoAddPercent(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, percent: parsed.data.percent === "0" ? "auto" : asAutoAddPercent(parsed.data.percent) });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * How long passed, handled entries are kept before periodic cleanup removes
 * them (the owner, 2026-10-28; `docs/data-retention.md`): an Admin picks the
 * household's retention window, or turns cleanup off. Picked, not typed.
 */
const retentionWindowSchema = z.object({
  householdId: z.uuid(),
  window: z.enum(["off", ...RETENTION_WINDOW_CHOICES.map(String)] as [string, ...string[]]),
});

export async function saveRetentionWindowAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = retentionWindowSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    const days = parsed.data.window === "off" ? null : Number(parsed.data.window);
    await saveRetentionWindow(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, days });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/privacy");
  return { notice: "saved" };
}

/**
 * Record first (the owner, 2026-11-14, `homebrain/intake/record-first.ts`): an Admin
 * picks what "Wait for Approval" holds, how money and health entries are
 * recorded, and what happens to email from a new sender. Each one reversible
 * on its own.
 */
const recordFirstSchema = z.discriminatedUnion("setting", [
  z.object({ householdId: z.uuid(), setting: z.literal("approvalScope"), value: z.enum(APPROVAL_SCOPES) }),
  z.object({ householdId: z.uuid(), setting: z.literal("moneyHealth"), value: z.enum(MONEY_HEALTH_MODES) }),
  z.object({ householdId: z.uuid(), setting: z.literal("outsideSenders"), value: z.enum(OUTSIDE_SENDER_MODES) }),
]);

export async function saveRecordFirstAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = recordFirstSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveRecordFirst(supabase, { ...parsed.data, actorMemberId: membership.memberId });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * "Who may file health records for others" (the owner, 2026-11-20): an Admin
 * picks the adults (or, explicitly, a helper) whose health documents naming
 * another household member are filed for that person at once, as Checking.
 * Never a child; nobody by default. Saved as a new audited policy version.
 */
const healthFilersSchema = z.object({ householdId: z.uuid(), members: z.array(z.uuid()).max(20) });

export async function saveHealthFilersAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = healthFilersSchema.safeParse({ householdId: formData.get("householdId"), members: formData.getAll("members") });
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveHealthFilers(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, memberIds: parsed.data.members });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * "Tidy up items that no longer apply" (the owner, 2026-11-03): an Admin
 * decides whether HomeSend's daily tidy may archive waiting items that no
 * longer apply (`homebrain/intake/tidy.ts`). On unless turned off.
 */
const homesendTidySchema = z.object({ householdId: z.uuid(), on: z.enum(["on", "off"]) });

export async function saveHomeSendTidyAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = homesendTidySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveHomeSendTidy(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, on: parsed.data.on === "on" });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

/**
 * The "Nothing waits" switches (2026-11-14): "Remind about entries still
 * Checking" (decision 3) and "Apply a question's default after a day"
 * (decision 4), both on unless turned off; "Ask me to confirm entries still
 * Checking" (2026-11-20), off unless turned on. An Admin's.
 */
const nothingWaitsSchema = z.object({ householdId: z.uuid(), which: z.enum(["remind_checking", "apply_defaults", "ask_checking"]), on: z.enum(["on", "off"]) });

export async function saveNothingWaitsAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = nothingWaitsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await saveNothingWaits(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, which: parsed.data.which, on: parsed.data.on === "on" });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "saved" };
}

const forgetLearnedSchema = z.object({ householdId: z.string().uuid(), id: z.string().uuid().optional() });

/**
 * "Forget" on what HomeSend has learned (14-066): an Admin clears one thing
 * HomeSend remembered about who a sender's items are for, or all of it.
 * HomeSend then asks again the next time. Audited with the count only.
 */
export async function forgetLearnedAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const raw = Object.fromEntries(formData);
  const parsed = forgetLearnedSchema.safeParse({ householdId: raw.householdId, id: raw.id || undefined });
  if (!parsed.success) return { error: "Please try again." };
  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    const count = await forgetLearnedDefaults(supabase, parsed.data.householdId, parsed.data.id);
    await auditChange({ householdId: parsed.data.householdId, actorMemberId: membership.memberId, eventType: "homesend.learned_forgotten", targetTable: "homesend_learned_defaults", targetId: parsed.data.id ?? null, metadata: { count, all: !parsed.data.id } });
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings/ai");
  return { notice: "forgotten" };
}
