import "server-only";

import { createWonderWorksClient, careersBase, type WonderWorksClient } from "@wonderhome/core/careers/wonderworks";
import { readCareersKey } from "@wonderhome/core/careers/key-store";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { createClient } from "@wonderhome/core/db/server";
import { platformCan, requirePlatformAdmin, type PlatformAdmin } from "@wonderhome/core/platform/admin";
import { runtimeEnv } from "@wonderhome/core/platform/settings/runtime-env";

/**
 * The careers pages' one way to WonderWorks (the owner, 2026-10-21). Server
 * only: the career-site key is read here, from Vault or the environment
 * fallback, and handed straight to the client. No page, action result, log
 * line or error carries it.
 *
 * `WONDERWORKS_CAREERS_URL` may point at another WonderWorks on wonderapps.biz
 * (a staging one); anything else is refused and careers reads as unavailable.
 */

export const CAREERS_APP_NAME = "WonderHome";

export type CareersConnection = { state: "ready"; client: WonderWorksClient } | { state: "needs_setup" } | { state: "bad_address" };

export async function careersConnection(): Promise<CareersConnection> {
  const base = careersBase(runtimeEnv().WONDERWORKS_CAREERS_URL);
  if (!base) return { state: "bad_address" };
  const key = await readCareersKey(createAdminClient());
  if (!key) return { state: "needs_setup" };
  return { state: "ready", client: createWonderWorksClient({ key: key.key, base }) };
}

/** A signed-in platform admin who may manage careers, or null for anyone else (signed out included). */
export async function careersStaff(): Promise<PlatformAdmin | null> {
  try {
    const admin = await requirePlatformAdmin(await createClient());
    return platformCan(admin, "careers.manage") ? admin : null;
  } catch {
    return null;
  }
}
