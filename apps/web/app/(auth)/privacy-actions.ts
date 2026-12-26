"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { CONTENT_CLASSES, DEFAULT_DATA_USE, type ContentClass } from "@wonderhome/core/ai/privacy";
import { loadDataUse, saveDataUse } from "@wonderhome/core/ai/privacy-repository";
import { toErrorBody } from "@wonderhome/core/api/errors";
import { createClient, verifyUser } from "@wonderhome/core/db/server";
import { createIsolatedClient } from "@wonderhome/core/db/isolated";
import { adminGrant } from "@wonderhome/core/db/admin-context";
import { loadBillingTerms } from "@wonderhome/core/billing/account";
import { ownerCandidates, transferOwnership } from "@wonderhome/core/household/ownership";
import { isHouseholdOwner } from "@wonderhome/core/household/reset-policy";
import { requireHouseholdAdmin, requireMembership } from "@wonderhome/core/identity/households";
import { formatterFor } from "@wonderhome/core/i18n/format";
import { preferencesOf } from "@wonderhome/core/i18n/preferences";
import { cancelDeletion, deletionStanding, requestDeletion } from "@wonderhome/core/privacy/repository";
import { STEP_UP_PURPOSES } from "@wonderhome/core/security/step-up";
import { recordFreshSignIn, verifyStepUp } from "@wonderhome/core/security/step-up-repository";

import { tellAccount } from "../_lib/account-mail";
import { memberLocale } from "../_lib/entry-locale";
import type { OwnershipState } from "../_lib/ownership-state";
import { confirmStaffPassword, staffStepUp } from "../_lib/platform-step-up";
import { safeReturnTo } from "../_lib/return-to";
import type { ActionState } from "./actions";

/**
 * Changing what a household agrees to send a model provider (story 15-005).
 *
 * The form posts a checkbox per class, so what arrives is exactly what the
 * person ticked — the absent ones are the ones they did not. That matters
 * more than it sounds: a partial update that merges with what was there
 * before would mean unticking a box does nothing, which is the worst possible
 * behaviour for a consent control.
 *
 * `credential` is not offered and is stripped if it arrives anyway. A
 * household cannot agree to send its own keys.
 */

const dataUseSchema = z.object({
  householdId: z.uuid(),
  allowProviderContent: z.literal(["on", "off"]).optional(),
  maxItems: z.coerce.number().int().min(1).max(50).optional(),
  /** Voice to Google: "default" follows WonderHome's platform default; "on"/"off" is the household's own answer. */
  googleVoice: z.literal(["default", "on", "off"]).optional(),
});

export async function saveDataUseAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = dataUseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the choices above." };
  }

  const { householdId, allowProviderContent, maxItems, googleVoice } = parsed.data;

  const ticked = formData
    .getAll("allowedClasses")
    .filter((value): value is string => typeof value === "string")
    .filter((value): value is ContentClass => CONTENT_CLASSES.includes(value as ContentClass))
    .filter((value) => value !== "credential");

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, householdId);
    // A form without the voice choice never erases an answer the household gave (owner, 2026-11-22).
    const voiceAnswer = googleVoice === undefined ? (await loadDataUse(supabase, householdId)).googleVoice : googleVoice === "default" ? undefined : googleVoice === "on";

    await saveDataUse(supabase, {
      householdId,
      actorMemberId: membership.memberId,
      policy: {
        allowProviderContent: allowProviderContent === "on",
        allowedProviders: DEFAULT_DATA_USE.allowedProviders,
        allowedClasses: ticked,
        // Never offered as a choice: no provider call can honour it (HOME-31).
        allowRetention: false,
        maxItems: maxItems ?? DEFAULT_DATA_USE.maxItems,
        ...(typeof voiceAnswer === "boolean" ? { googleVoice: voiceAnswer } : {}),
      },
    });

  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
  revalidatePath("/settings");
  revalidatePath("/settings/ai");
  // Sent here to fix something (HomeTalk's Gemini Live, say): back where they were.
  const back = safeReturnTo(formData.get("returnTo"));
  if (back) redirect(back);
  return { notice: "Saved. This takes effect on the next thing you ask." };
}

/**
 * Confirming it is you, and acting on what that unlocks (story 15-007).
 *
 * The step-up is a separate action from the thing it protects, and
 * deliberately so: the person types their password, sees that it was
 * accepted, and then chooses. A single form that took a password and did the
 * irreversible thing in the same submit would make the password the decision.
 */

const stepUpSchema = z.object({
  householdId: z.uuid(),
  purpose: z.enum(STEP_UP_PURPOSES),
  password: z.string().min(1, { error: "Enter your password." }).max(200),
});

export async function confirmItIsYouAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = stepUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter your password." };
  }

  const { householdId, purpose, password } = parsed.data;

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, householdId);
    const user = await verifyUser(supabase);
    if (!user?.email) return { error: "We could not confirm who you are. Please sign in again." };

    const result = await verifyStepUp(supabase, {
      householdId,
      memberId: membership.memberId,
      email: user.email,
      password,
      purpose,
      createIsolatedClient,
    });

    if (!result.ok) return { error: result.reason };

    revalidatePath("/settings/privacy");
    return { notice: "Confirmed. You can go ahead below." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
}

const deletionSchema = z.object({ householdId: z.uuid() });

export async function requestDeletionAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = deletionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Something was missing. Please try again." };

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);

    // An account that signs in with Google alone has no password to confirm: a
    // fresh Google sign-in, read from the verified session, is its proof.
    const isOwner = membership.roles.includes("head");
    const [candidates, terms] = isOwner
      ? await Promise.all([ownerCandidates(supabase, parsed.data.householdId, membership.memberId), loadBillingTerms(supabase, parsed.data.householdId)])
      : [[], null];
    const standing = deletionStanding({ isOwner, candidates: candidates.length, terms });
    if (standing === "member" || standing === "closes_home") {
      const proof = await staffStepUp();
      if (proof.method === "google" && proof.freshUntil) {
        await recordFreshSignIn({ householdId: parsed.data.householdId, memberId: membership.memberId, purpose: "deletion" });
      }
    }

    const { actsAt } = await requestDeletion(supabase, {
      householdId: parsed.data.householdId,
      memberId: membership.memberId,
      standing,
    });

    const [user, { t, language }] = await Promise.all([verifyUser(supabase), memberLocale(membership)]);
    if (user?.email) {
      const date = formatterFor(preferencesOf(membership.locale, membership.household.timezone)).date(actsAt, "full");
      tellAccount(user.email, { kind: "deletion_scheduled", date, household: membership.household.name, closesHome: standing === "closes_home" }, { t, lang: language });
    }

    revalidatePath("/settings/privacy");
    return {
      notice: `Understood. Nothing happens yet — your data is scheduled to be deleted on ${actsAt.toDateString()}, and you can call it off until then.`,
    };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
}

const cancelSchema = z.object({ householdId: z.uuid(), requestId: z.uuid() });

export async function cancelDeletionAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = cancelSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Something was missing. Please try again." };

  try {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, parsed.data.householdId);

    await cancelDeletion(supabase, {
      householdId: parsed.data.householdId,
      memberId: membership.memberId,
      requestId: parsed.data.requestId,
    });

    const [user, { t, language }] = await Promise.all([verifyUser(supabase), memberLocale(membership)]);
    if (user?.email) tellAccount(user.email, { kind: "deletion_called_off" }, { t, lang: language });

    revalidatePath("/settings/privacy");
    return { notice: "Called off. Nothing will be deleted." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "privacy").body.error.message };
  }
}

const ownershipSchema = z.object({
  householdId: z.uuid(),
  newOwnerMemberId: z.uuid(),
  password: z.string().max(200).optional(),
});

/**
 * Handing the home to another adult. The same order of checks as Reset home:
 * signed in and the owner, then a fresh step-up, then a grant only the owner
 * can be given and a database function that checks both people again.
 */
export async function handOverOwnershipAction(_previous: OwnershipState, formData: FormData): Promise<OwnershipState> {
  const parsed = ownershipSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { code: "invalid" };
  const { householdId, newOwnerMemberId, password } = parsed.data;

  const supabase = await createClient();
  const user = await verifyUser(supabase);
  if (!user) return { code: "not_owner" };
  const membership = await requireMembership(supabase, householdId).catch(() => null);
  if (!membership || !isHouseholdOwner(membership)) return { code: "not_owner" };

  const check = await confirmStaffPassword(password ?? "");
  if (check !== "ok") return { code: check };

  const outcome = await transferOwnership(adminGrant.householdOwner(membership, "hand over ownership"), {
    householdId,
    actorProfileId: user.id,
    newOwnerMemberId,
  });
  if (outcome !== "ok") return { code: outcome };

  revalidatePath("/", "layout");
  redirect("/settings/privacy?handedOver=1#ownership");
}
