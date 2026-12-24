import type { SupabaseClient } from "@supabase/supabase-js";
import { readHouseholdKey } from "../../ai/credentials";
import { currentPlatformKey, resolveModelKey } from "../../ai/model-key";
import { createChannelDecider, type ChannelDecider } from "./channel-decide";
import { intakeSharing } from "./sharing";

/** The household's model for deciding what a channel message is, or null (no key, or its data-use policy says no): the rules decide then. */
export async function channelDeciderForHousehold(admin: SupabaseClient, householdId: string): Promise<ChannelDecider | null> {
  const householdKey = await readHouseholdKey(householdId).catch(() => null);
  const key = resolveModelKey(householdKey, await currentPlatformKey());
  const shared = (await intakeSharing(admin, householdId, key)) === "shared";
  return shared && key.provider && key.key ? createChannelDecider(key.provider, key.key) : null;
}
