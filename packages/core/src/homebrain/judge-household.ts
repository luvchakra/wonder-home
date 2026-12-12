import type { SupabaseClient } from "@supabase/supabase-js";
import { readHouseholdKey } from "../ai/credentials";
import { currentPlatformKey, resolveModelKey } from "../ai/model-key";
import { routeToProvider } from "../ai/privacy";
import { loadDataUse } from "../ai/privacy-repository";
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
