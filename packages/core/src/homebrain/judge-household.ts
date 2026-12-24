import type { SupabaseClient } from "@supabase/supabase-js";
import { readHouseholdKey } from "../ai/credentials";
import { currentPlatformKey, resolveModelKey } from "../ai/model-key";
import { routeToProvider } from "../ai/privacy";
import { loadDataUse } from "../ai/privacy-repository";
import { intakeSharing } from "./intake/sharing";
import { createJudge, type Judge } from "./judge";

/** The household's judge (`judge.ts`), or null (no key, or its data-use policy says no): the rules decide then. */
export async function judgeForHousehold(client: SupabaseClient, householdId: string): Promise<Judge | null> {
  try {
    const [policy, householdKey] = await Promise.all([loadDataUse(client, householdId), readHouseholdKey(householdId).catch(() => null)]);
    const key = resolveModelKey(householdKey, await currentPlatformKey());
    const route = routeToProvider({ provider: key.provider, keySource: key.source, policy, hasContent: true });
    return route.ok && key.provider && key.key ? createJudge(key.provider, key.key) : null;
  } catch {
    return null;
  }
}

/**
 * The same judge for a decision about something sent to HomeSend (which bill
 * it is, whether it is the household's own, who sent it): only where the
 * household shares what it sends in (HOME-26, `intake/sharing.ts`).
 */
export async function judgeForIntake(client: SupabaseClient, householdId: string): Promise<Judge | null> {
  try {
    const key = resolveModelKey(await readHouseholdKey(householdId).catch(() => null), await currentPlatformKey());
    if (!key.provider || !key.key || (await intakeSharing(client, householdId, key)) !== "shared") return null;
    return createJudge(key.provider, key.key);
  } catch {
    return null;
  }
}
