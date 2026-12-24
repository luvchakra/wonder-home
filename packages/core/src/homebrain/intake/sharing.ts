import type { SupabaseClient } from "@supabase/supabase-js";

import type { KeySource, ModelProvider } from "../../ai/model-key";
import { routeToProvider, type ContentClass, type DataUsePolicy } from "../../ai/privacy";
import { readDataUse } from "../../ai/privacy-repository";

/**
 * Whether what was sent to HomeSend may go to an AI provider at all (HOME-26):
 * the household's own "What the assistant may share", checked before any read.
 *
 * What a photo, a PDF or a forwarded message holds is known only once it has
 * been read, so it can't be sorted into kinds first and only the allowed kinds
 * sent. It goes only while every kind it could turn out to be is allowed: with
 * health unticked, a photo that might be a lab report stays here. An item held
 * back is kept (`notShared`) for a person to fill in, never guessed at.
 */

/** Every kind of information something sent in may turn out to hold. */
export const INTAKE_CLASSES: readonly ContentClass[] = ["general", "child", "health", "financial", "location", "private_message"];

/** Pure: whether this policy lets something unread go to this provider. */
export function mayShareIntake(policy: DataUsePolicy, key: { provider: ModelProvider | null; source: KeySource }): boolean {
  if (!policy.allowProviderContent || !INTAKE_CLASSES.every((entry) => policy.allowedClasses.includes(entry))) return false;
  // No key is a different answer ("no provider"), and the caller's to give.
  if (key.source === "none" || !key.provider) return true;
  return routeToProvider({ provider: key.provider, keySource: key.source, policy, hasContent: true }).ok;
}

/** The same, read for the household. A choice that can't be read is never taken as a yes: "unknown", so nothing is sent now. */
export async function intakeSharing(client: SupabaseClient, householdId: string, key: { provider: ModelProvider | null; source: KeySource }): Promise<"shared" | "not_shared" | "unknown"> {
  const policy = await readDataUse(client, householdId).catch(() => null);
  if (!policy) return "unknown";
  return mayShareIntake(policy, key) ? "shared" : "not_shared";
}
