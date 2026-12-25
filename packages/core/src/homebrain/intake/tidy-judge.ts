import type { SupabaseClient } from "@supabase/supabase-js";
import { readHouseholdKey } from "../../ai/credentials";
import { currentPlatformKey, resolveModelKey } from "../../ai/model-key";
import { createTidyJudge, type TidyJudge } from "./tidy-model";
import { intakeSharing } from "./sharing";

export async function judgeForHousehold(admin: SupabaseClient, householdId: string): Promise<TidyJudge | null> {
  const householdKey = await readHouseholdKey(householdId).catch(() => null);
  const key = resolveModelKey(householdKey, (await currentPlatformKey()));
  const shared = (await intakeSharing(admin, householdId, key)) === "shared";
  return shared && key.provider && key.key ? createTidyJudge(key.provider, key.key) : null;
}
