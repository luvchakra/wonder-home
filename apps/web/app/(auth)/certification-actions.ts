"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createAdminClient } from "@wonderhome/core/db/admin";
import { createClient } from "@wonderhome/core/db/server";
import { forgetHouseholdContext } from "@wonderhome/core/conversation/brain";
import { applyReview, type CertificationItem } from "@wonderhome/core/household/certification";
import { requireMembership } from "@wonderhome/core/identity/households";
import { homebrainCorrectionEvidence, recordCorrectionEvidence } from "@wonderhome/core/evaluation/evidence";
import { reportError } from "@wonderhome/core/observability/error-reporter";
import { log } from "@wonderhome/core/observability/logger";

import type { ActionState } from "./actions";

/**
 * Reviewing what WonderHome believes: confirm, correct, remove or defer.
 *
 * Reviews are written server-side so the reviewer is the authenticated
 * member rather than whoever the request claimed, and the item's status
 * follows the domain rule in `applyReview` rather than a free-text update.
 */
const schema = z
  .object({
    householdId: z.uuid(),
    itemId: z.uuid(),
    decision: z.enum(["confirmed", "corrected", "removed", "deferred"]),
    correction: z.string().trim().max(300).optional(),
  })
  .refine((value) => value.decision !== "corrected" || Boolean(value.correction), {
    error: "Say what’s actually true before correcting it.",
    path: ["correction"],
  });

const addBeliefSchema = z.object({
  householdId: z.uuid(),
  category: z.enum(["family_roles", "home_routines", "education", "finance", "lifestyle", "safety"]),
  claim: z.string().trim().min(1, { error: "Say what's true." }).max(300),
});

/**
 * Telling WonderHome something directly — the manual half of Certification's
 * "add a belief", which previously only opened the AI chat (rule 3: one door
 * to the assistant, not a shortcut duplicated on every screen; rule 2: an
 * entity a household can create must have a manual path too).
 *
 * Written straight to `confirmed`: a household member typing this in has
 * stated it, the same standing a correction already gets in
 * `reviewCertificationAction`.
 */
export async function addBeliefAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = addBeliefSchema.safeParse({
    householdId: formData.get("householdId"),
    category: formData.get("category"),
    claim: formData.get("claim"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the details above." };
  }

  const supabase = await createClient();
  try {
    const membership = await requireMembership(supabase, parsed.data.householdId);
    if (membership.memberType === "child") {
      return { error: "Only an adult in the household can tell WonderHome something new." };
    }

    const now = new Date().toISOString();
    // The review tables are read-only to a session by design (RLS has no
    // insert policy), so the write is the server's, after the membership and
    // adult check above — the same shape reviewCertificationAction uses.
    const { error } = await createAdminClient().from("certification_items").insert({
      household_id: parsed.data.householdId,
      category: parsed.data.category,
      claim: parsed.data.claim,
      scope: "household",
      source_type: "setup",
      source_detail: `added by ${membership.displayName}`,
      status: "confirmed",
      risk_level: "low",
      last_reviewed_at: now,
      last_reviewed_by: membership.memberId,
    });
    if (error) throw new Error(`addBelief failed: ${error.code ?? "unknown"}`);

    forgetHouseholdContext(parsed.data.householdId);
    revalidatePath("/certification");
    return { notice: "Added, and registered — it's your own household saying so." };
  } catch (error) {
    log.warn("adding a belief failed", { reason: error instanceof Error ? error.name : "unknown" });
    return { error: "That didn't go through. Please try again." };
  }
}

type Decision = "confirmed" | "corrected" | "removed" | "deferred";
type Reviewer = Awaited<ReturnType<typeof requireMembership>>;

/**
 * One decision on one item, after the caller has checked the reviewer is an
 * adult of the household: the item's status by `applyReview`, the memory
 * HomeBrain reads, a correction as a new item, the evidence and the review
 * trail. The single path for a review, whether one item or many.
 */
async function reviewItem(
  supabase: Awaited<ReturnType<typeof createClient>>,
  membership: Reviewer,
  input: { householdId: string; itemId: string; decision: Decision; correction?: string },
): Promise<{ found: boolean; correction: string | null }> {
  const { householdId, itemId, decision } = input;
  const { data: row } = await supabase
    .from("certification_items")
    .select("id, memory_id, category, claim, scope, member_id, source_type, source_detail, status, risk_level, last_reviewed_at")
    .eq("id", itemId)
    .eq("household_id", householdId)
    .maybeSingle();
  if (!row) return { found: false, correction: null };

  const item: CertificationItem = {
    id: row.id as string,
    category: row.category as CertificationItem["category"],
    claim: row.claim as string,
    sourceType: row.source_type as CertificationItem["sourceType"],
    sourceDetail: (row.source_detail as string | null) ?? null,
    status: row.status as CertificationItem["status"],
    riskLevel: row.risk_level as CertificationItem["riskLevel"],
    lastReviewedAt: row.last_reviewed_at ? new Date(row.last_reviewed_at as string) : null,
  };
  const now = new Date();
  const updated = applyReview(item, decision, now);
  const correction = decision === "corrected" ? input.correction ?? null : null;

  const admin = createAdminClient();
  // Each write is checked: "Removed" was once said whether or not anything was (HOME-70).
  const must = (error: { code?: string } | null, what: string) => {
    if (error) throw new Error(`${what} failed: ${error.code ?? "unknown"}`);
  };

  // What HomeBrain actually reads (Wave 2 §8): a belief HomeTalk learned
  // lives in `memories`, and a decision here has to reach it — confirmed
  // becomes the household's word, removed stops being believed, corrected
  // replaces it with what the person just said. Only one belief of a kind may
  // be held at a time, so the old one steps aside first and is put back if
  // the new words can't be kept: the household is never left with neither.
  const memoryId = (row.memory_id as string | null) ?? null;
  const believed = ["learned", "confirmed"];
  let replacementMemoryId: string | null = null;
  if (memoryId && correction) {
    const { data: previous, error } = await admin.from("memories").select("scope, member_id, category, key, status").eq("id", memoryId).maybeSingle();
    must(error, "reading the belief");
    if (previous) {
      const { error: retireError } = await admin.from("memories").update({ status: "superseded" }).eq("id", memoryId).in("status", believed);
      must(retireError, "retiring the belief");
      const { data: replacement, error: replaceError } = await admin
        .from("memories")
        .insert({
          household_id: householdId,
          scope: previous.scope,
          member_id: previous.member_id,
          category: previous.category,
          key: previous.key,
          value: { statement: correction },
          source_type: "conversation",
          confidence: 1,
          status: "confirmed",
        })
        .select("id")
        .single();
      if (replaceError) {
        const { error: restoreError } = await admin.from("memories").update({ status: previous.status }).eq("id", memoryId);
        if (restoreError) reportError({ message: "A belief was not put back after a failed correction", context: { code: restoreError.code ?? "unknown" } });
      }
      must(replaceError, "keeping the correction");
      replacementMemoryId = (replacement?.id as string | undefined) ?? null;
    }
  }

  if (correction) {
    const { error: insertError } = await admin.from("certification_items").insert({
      memory_id: replacementMemoryId,
      household_id: householdId,
      category: item.category,
      claim: correction,
      scope: row.scope,
      member_id: row.member_id,
      source_type: "conversation",
      source_detail: `corrected by ${membership.displayName}`,
      // A person just stated it, so it is confirmed by the family from the start.
      status: "confirmed",
      risk_level: item.riskLevel,
      last_reviewed_at: now.toISOString(),
      last_reviewed_by: membership.memberId,
    });
    must(insertError, "keeping the correction");
  }

  if (memoryId && (decision === "confirmed" || decision === "removed")) {
    const change = decision === "confirmed" ? { status: "confirmed", confidence: 1 } : { status: "rejected" };
    const { error } = await admin.from("memories").update(change).eq("id", memoryId).in("status", believed);
    must(error, "changing the belief");
  }

  // The retired item keeps the claim it had: the correction is a new item
  // (above), so what was believed and what replaced it are both on record.
  const { error: updateError } = await admin
    .from("certification_items")
    .update({
      status: updated.status,
      last_reviewed_at: now.toISOString(),
      last_reviewed_by: membership.memberId,
    })
    .eq("id", item.id);
  must(updateError, "the review");

  // A belief WonderHome held, corrected by a person, is evaluation
  // evidence (Wave 5 §13) — alongside the review history, never instead.
  if (correction) {
    await recordCorrectionEvidence(admin, {
      householdId: householdId,
      surface: "homebrain",
      sourceType: "certification_item",
      sourceId: item.id,
      memberId: membership.memberId,
      evidence: homebrainCorrectionEvidence(item.claim, correction),
    }).catch((error) => log.warn("correction evidence not recorded", { reason: error instanceof Error ? error.message : "unknown" }));
  }

  const { error: trailError } = await admin.from("certification_reviews").insert({
    household_id: householdId,
    item_id: item.id,
    reviewer_member_id: membership.memberId,
    decision: decision,
    previous_value: { claim: item.claim, status: item.status },
    new_value: { claim: correction ?? item.claim, status: updated.status },
  });
  // The decision stands without its line in the trail; the gap is reported, not blamed on the person.
  if (trailError) reportError({ message: "A review left no trail", context: { code: trailError.code ?? "unknown" } });
  return { found: true, correction };
}

export async function reviewCertificationAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = schema.safeParse({
    householdId: formData.get("householdId"),
    itemId: formData.get("itemId"),
    decision: formData.get("decision"),
    correction: formData.get("correction") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "That review could not be read. Please try again." };
  }

  const supabase = await createClient();
  try {
    const membership = await requireMembership(supabase, parsed.data.householdId);
    // Children read their own items; changing what the household believes is an adult's call.
    if (membership.memberType !== "adult") {
      return { error: "Only an adult in the household can review what WonderHome believes." };
    }

    const reviewed = await reviewItem(supabase, membership, parsed.data);
    if (!reviewed.found) {
      return { error: "That item is no longer there — it may already have been reviewed." };
    }
    const correction = reviewed.correction;

    // HomeBrain answers from what was just decided, not from a copy read a moment ago.
    forgetHouseholdContext(parsed.data.householdId);
    revalidatePath("/certification");
    return {
      notice:
        parsed.data.decision === "confirmed"
          ? "Registered."
          : parsed.data.decision === "removed"
            ? "Removed."
            : parsed.data.decision === "corrected"
              ? `Corrected. WonderHome now believes: “${correction}” — it’s under Confirmed.`
              : "Left for later.",
    };
  } catch (error) {
    reportError({ message: "Reviewing a belief failed", cause: error });
    return { error: "That review didn’t go through. Please try again." };
  }
}

const bulkSchema = z.object({
  householdId: z.uuid(),
  itemIds: z.array(z.uuid()).min(1, { error: "Choose at least one." }).max(100, { error: "At most 100 at a time." }),
  decision: z.enum(["confirmed", "removed", "deferred"]),
});

/**
 * The same decision on several items at once — Confirm, Remove or Later for
 * everything selected. A correction is always one item's own words, so it is
 * never a bulk decision. Each item goes through `reviewItem`, so the trail
 * reads exactly as if each had been decided on its own.
 */
export async function reviewManyAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = bulkSchema.safeParse({
    householdId: formData.get("householdId"),
    itemIds: [...new Set(formData.getAll("itemIds").map(String))],
    decision: formData.get("decision"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That review could not be read. Please try again." };

  const supabase = await createClient();
  try {
    const membership = await requireMembership(supabase, parsed.data.householdId);
    if (membership.memberType !== "adult") {
      return { error: "Only an adult in the household can review what WonderHome believes." };
    }
    let done = 0;
    for (const itemId of parsed.data.itemIds) {
      const reviewed = await reviewItem(supabase, membership, { householdId: parsed.data.householdId, itemId, decision: parsed.data.decision });
      if (reviewed.found) done += 1;
    }
    forgetHouseholdContext(parsed.data.householdId);
    revalidatePath("/certification");
    const verb = parsed.data.decision === "confirmed" ? "Registered" : parsed.data.decision === "removed" ? "Removed" : "Left for later:";
    const skipped = parsed.data.itemIds.length - done;
    return { notice: `${verb} ${done} ${done === 1 ? "item" : "items"}.${skipped > 0 ? ` ${skipped} had already been reviewed.` : ""}` };
  } catch (error) {
    reportError({ message: "Reviewing several beliefs failed", cause: error });
    return { error: "Some of that didn’t go through. Please check the list and try again." };
  }
}
