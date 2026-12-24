"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toErrorBody } from "@wonderhome/core/api/errors";
import { createClient } from "@wonderhome/core/db/server";
import { WRITTEN_POLICY_CATEGORY } from "@wonderhome/core/household/spending-limit";
import { AUTONOMY_MODES } from "@wonderhome/core/household/autonomy";
import { slugifyOutcomeKey, type PolicyCondition } from "@wonderhome/core/household/configuration";
import { proposeConfiguration } from "@wonderhome/core/household/configuration-intent";
import {
  applyConfigurationChange,
  listResponsibilities,
  policyVersions,
  removeResponsibility,
  retirePolicy,
  savePlaybookItem,
  savePolicy,
  saveResponsibility,
  setAutonomyForOutcomes,
  setPlaybookItemActive,
} from "@wonderhome/core/household/configuration-repository";
import { acceptRebalance } from "@wonderhome/core/household/workload-repository";
import { listMembers, requireHouseholdAdmin } from "@wonderhome/core/identity/households";

import type { ActionState } from "./actions";

/**
 * Saving the household's operating model, one step at a time (story 02-001).
 *
 * Each step saves on its own, which is what makes the wizard resumable: the
 * next visit reads the household's real configuration to decide what is
 * already done, rather than a half-finished draft kept in a browser. Nothing
 * here is UI-only state.
 *
 * Every action re-checks that the caller is an administrator. The wizard is
 * only shown to one, but a hidden form is not a permission.
 */

const responsibilitySchema = z.object({
  householdId: z.uuid(),
  outcomeKey: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/, { error: "That is not a valid outcome key." }),
  primaryMemberId: z.union([z.uuid(), z.literal("")]).transform((value) => value || null),
  backupMemberId: z.union([z.uuid(), z.literal("")]).transform((value) => value || null),
  aiMode: z.enum(AUTONOMY_MODES),
  priority: z.coerce.number().int().min(1).max(5),
});

export async function saveResponsibilityAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = responsibilitySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  try {
    const supabase = await createClient();
    const { householdId, ...responsibility } = parsed.data;
    const membership = await requireHouseholdAdmin(supabase, householdId);
    const members = await listMembers(supabase, householdId, membership.household.ownerMemberId);

    const saved = await saveResponsibility(supabase, {
      householdId,
      actorMemberId: membership.memberId,
      members,
      responsibility,
    });

    revalidatePath("/settings");
    revalidatePath("/household/responsibilities");
    revalidatePath("/househelper");
    return { notice: `Saved. ${saved.downstream.join(" ")}` };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

const rebalanceSchema = z.object({
  householdId: z.uuid(),
  outcomeKey: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/),
  fromMemberId: z.uuid(),
  toMemberId: z.uuid(),
});

/** Accepting one suggested swap (story 03-008): the backup takes the outcome, the owner backs it up. */
export async function acceptRebalanceAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = rebalanceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "That suggestion could not be read. Please try again." };

  try {
    const supabase = await createClient();
    const { householdId, ...swap } = parsed.data;
    const membership = await requireHouseholdAdmin(supabase, householdId);
    const members = await listMembers(supabase, householdId, membership.household.ownerMemberId);
    const { changed } = await acceptRebalance(supabase, { householdId, actorMemberId: membership.memberId, members, ...swap });
    revalidatePath("/household/responsibilities");
    revalidatePath("/househelper");
    return { notice: changed ? "Swapped. The backup owns it now, and the owner backs it up." : "Already swapped." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

const groupAutonomySchema = z.object({
  householdId: z.uuid(),
  // Comma-separated outcome keys, one group's worth (a key never holds a comma).
  outcomeKeys: z
    .string()
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/, { error: "That is not a valid outcome key." })).min(1).max(100)),
  aiMode: z.enum(AUTONOMY_MODES),
});

/** The group card on Responsibilities: one choice sets how far WonderHome goes for every responsibility under that label. */
export async function setGroupAutonomyAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = groupAutonomySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That choice could not be read. Please try again." };

  try {
    const supabase = await createClient();
    const { householdId, outcomeKeys, aiMode } = parsed.data;
    const membership = await requireHouseholdAdmin(supabase, householdId);
    const members = await listMembers(supabase, householdId, membership.household.ownerMemberId);
    const changed = await setAutonomyForOutcomes(supabase, { householdId, actorMemberId: membership.memberId, members, outcomeKeys, aiMode });
    revalidatePath("/household/responsibilities");
    revalidatePath("/settings");
    revalidatePath("/househelper");
    return { notice: `Updated ${changed} responsibilit${changed === 1 ? "y" : "ies"}.` };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

const removeResponsibilitySchema = z.object({
  householdId: z.uuid(),
  outcomeKey: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/, { error: "That is not a valid outcome key." }),
});

export async function removeResponsibilityAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = removeResponsibilitySchema.safeParse({
    householdId: formData.get("householdId"),
    outcomeKey: formData.get("outcomeKey"),
  });
  if (!parsed.success) return { error: "That responsibility could not be read. Please try again." };

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await removeResponsibility(supabase, {
      householdId: parsed.data.householdId,
      actorMemberId: membership.memberId,
      outcomeKey: parsed.data.outcomeKey,
    });
    revalidatePath("/settings");
    revalidatePath("/household/responsibilities");
    revalidatePath("/househelper");
    return { notice: "Removed. Nobody is assigned to this outcome anymore — add it again whenever you're ready." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

const playbookSchema = z.object({
  householdId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  outcomeDefinition: z.string().trim().min(1).max(500),
  startHour: z.union([z.coerce.number().int().min(0).max(23), z.literal("")]).optional(),
  endHour: z.union([z.coerce.number().int().min(0).max(23), z.literal("")]).optional(),
  escalateAfterHours: z.union([z.coerce.number().int(), z.literal("")]).optional(),
  dependsOnKey: z.string().optional(),
  /** Set when editing: the planner's key stays put even if the name is reworded. */
  outcomeKey: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/).optional(),
});

export async function savePlaybookAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = playbookSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  const { householdId, name, startHour, endHour, escalateAfterHours, dependsOnKey, outcomeKey, ...rest } = parsed.data;
  const hasWindow = typeof startHour === "number" && typeof endHour === "number";

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, householdId);

    const saved = await savePlaybookItem(supabase, {
      householdId,
      actorMemberId: membership.memberId,
      item: {
        ...rest,
        name,
        // The household names it once; the planner's own reference is
        // derived from that name rather than asked for a second time.
        outcomeKey: outcomeKey ?? slugifyOutcomeKey(name),
        operatingWindow: hasWindow ? { startHour, endHour } : null,
        escalateAfterHours: typeof escalateAfterHours === "number" ? escalateAfterHours : null,
      },
      dependsOnKey: dependsOnKey || null,
    });

    revalidatePath("/settings");
    return { notice: `Saved. ${saved.downstream.join(" ")}` };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

/** A box left empty is no answer; `z.coerce` alone would read it as 0. */
const optionalHour = z.preprocess((value) => (value === "" || value === null ? undefined : value), z.coerce.number().int().min(0).max(23).optional());

const policySchema = z.object({
  householdId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  /** Decimal, in the household's currency (rule 22); stored in minor units like every amount. */
  limit: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter the limit as an amount, such as 2000."),
  note: z.string().trim().max(300).optional(),
  /** Narrows the limit to certain hours (02-008). */
  conditionStartHour: optionalHour,
  conditionEndHour: optionalHour,
});

/**
 * Saves a spending limit — the only policy written by hand. The category is
 * set here, never read from the form: WonderHome's own settings live in the
 * same table, and one of them ("AI data use") saved through this form would
 * lose what the household had unticked (`household/spending-limit.ts`).
 */
export async function savePolicyAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = policySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  const { householdId, name, limit, note, conditionStartHour, conditionEndHour } = parsed.data;
  if ((conditionStartHour === undefined) !== (conditionEndHour === undefined)) return { error: "Give both hours, or neither." };
  const condition: PolicyCondition | null =
    conditionStartHour !== undefined && conditionEndHour !== undefined ? { kind: "hour_range", startHour: conditionStartHour, endHour: conditionEndHour } : null;

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, householdId);

    const saved = await savePolicy(supabase, {
      householdId,
      actorMemberId: membership.memberId,
      category: WRITTEN_POLICY_CATEGORY,
      name,
      rule: {
        limitMinor: Math.round(Number(limit) * 100),
        currency: membership.locale?.household.currency ?? "INR",
        ...(note ? { note } : {}),
      },
      condition,
    });

    revalidatePath("/settings");
    return { notice: `Saved. ${saved.downstream.join(" ")}` };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

/**
 * Teaching the household in a sentence (story 02-006).
 *
 * Two steps, and the split matters. The first reads the sentence and shows
 * what it would do; the second applies it. Nothing is written by the first,
 * and the second writes only what a person has seen.
 *
 * The confirm step deliberately takes the *sentence* back, not the change.
 * Re-deriving the change on the server is what stops a crafted form post
 * writing a responsibility nobody said out loud — the browser never gets to
 * hand back a change it was not given. It also catches the household moving
 * underneath the preview: if the sentence now means something different from
 * what was on screen, the new reading is shown instead of being applied.
 */

export type TeachState = {
  error?: string;
  notice?: string;
  /** Asked back when the sentence was not understood, or was ambiguous. */
  question?: string;
  examples?: string[];
  /** What would happen, waiting for a yes. */
  proposal?: { utterance: string; summary: string; downstream: string[] };
  downstream?: string[];
};

const teachSchema = z.object({
  householdId: z.uuid(),
  utterance: z.string().trim().min(1, { error: "Tell WonderHome something about how the home runs." }).max(300),
  /** The summary the person actually saw. Absent on the first pass. */
  agreedTo: z.string().max(300).optional(),
});

async function readProposal(householdId: string, utterance: string) {
  const supabase = await createClient();
  const membership = await requireHouseholdAdmin(supabase, householdId);
  const [members, existing, versions] = await Promise.all([
    listMembers(supabase, householdId, membership.household.ownerMemberId),
    listResponsibilities(supabase, householdId),
    policyVersions(supabase, householdId),
  ]);

  const proposal = proposeConfiguration(utterance, {
    members,
    existing,
    nextVersionFor: (category, name) => (versions.get(`${category}:${name}`) ?? 0) + 1,
  });

  return { supabase, membership, members, proposal };
}

export async function previewConfigurationAction(
  _previous: TeachState,
  formData: FormData,
): Promise<TeachState> {
  const parsed = teachSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check what you typed." };
  }

  const { householdId, utterance } = parsed.data;

  try {
    const { proposal } = await readProposal(householdId, utterance);

    switch (proposal.kind) {
      case "clarify":
        return { question: proposal.question, examples: [...proposal.examples] };
      case "refused":
        return { error: proposal.reason };
      case "change":
        return {
          proposal: { utterance, summary: proposal.summary, downstream: proposal.downstream },
        };
    }
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

export async function applyConfigurationAction(
  _previous: TeachState,
  formData: FormData,
): Promise<TeachState> {
  const parsed = teachSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check what you typed." };
  }

  const { householdId, utterance, agreedTo } = parsed.data;

  try {
    const { supabase, membership, members, proposal } = await readProposal(householdId, utterance);

    if (proposal.kind === "clarify") return { question: proposal.question, examples: [...proposal.examples] };
    if (proposal.kind === "refused") return { error: proposal.reason };

    if (agreedTo && agreedTo !== proposal.summary) {
      // Something about the household changed between seeing it and saying
      // yes. Applying the new meaning silently would be applying something
      // nobody agreed to.
      return {
        notice: "Something changed while you were reading. Here is what this means now.",
        proposal: { utterance, summary: proposal.summary, downstream: proposal.downstream },
      };
    }

    const saved = await applyConfigurationChange(supabase, {
      householdId,
      actorMemberId: membership.memberId,
      members,
      change: proposal.change,
    });

    revalidatePath("/settings");
    revalidatePath("/household/responsibilities");
    revalidatePath("/househelper");

    return { notice: proposal.summary, downstream: saved.downstream };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

/**
 * Pausing and resuming a playbook entry, and standing a policy down. Both
 * statuses were on screen before ("paused", "active") with nothing anywhere
 * that could set them.
 */
const playbookActiveSchema = z.object({ householdId: z.uuid(), outcomeKey: z.string().min(2), active: z.enum(["true", "false"]) });

export async function setPlaybookActiveAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = playbookActiveSchema.safeParse({
    householdId: formData.get("householdId"),
    outcomeKey: formData.get("outcomeKey"),
    active: formData.get("active"),
  });
  if (!parsed.success) return { error: "That entry could not be read. Please try again." };

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await setPlaybookItemActive(supabase, {
      householdId: parsed.data.householdId,
      actorMemberId: membership.memberId,
      outcomeKey: parsed.data.outcomeKey,
      active: parsed.data.active === "true",
    });
    revalidatePath("/settings");
    return { notice: parsed.data.active === "true" ? "Resumed. WonderHome plans around it again." : "Paused. It stays on record; WonderHome just stops planning around it." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}

const retirePolicySchema = z.object({ householdId: z.uuid(), policyId: z.uuid() });

export async function retirePolicyAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = retirePolicySchema.safeParse({ householdId: formData.get("householdId"), policyId: formData.get("policyId") });
  if (!parsed.success) return { error: "That policy could not be read. Please try again." };

  try {
    const supabase = await createClient();
    const membership = await requireHouseholdAdmin(supabase, parsed.data.householdId);
    await retirePolicy(supabase, { householdId: parsed.data.householdId, actorMemberId: membership.memberId, policyId: parsed.data.policyId, category: WRITTEN_POLICY_CATEGORY });
    revalidatePath("/settings");
    return { notice: "Stood down. Every order still needs a person's OK." };
  } catch (thrown) {
    return { error: toErrorBody(thrown, "configuration").body.error.message };
  }
}
