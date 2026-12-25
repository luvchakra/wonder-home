import { runtimeEnv, type Env } from "../platform/settings/runtime-env";

/**
 * Who the public pages name as running WonderHome (HOME-03; owner, 2026-12-25:
 * "Give the option to set these values in platform admin console … For now,
 * keep the legal name as Wonder Apps").
 *
 * Both are saved in Platform admin → Configuration → Legal pages. The address
 * is never guessed: until one is saved it is null, and a page leaves its
 * sentence out.
 */
export const DEFAULT_LEGAL_NAME = "Wonder Apps";

export type LegalIdentity = { name: string; address: string | null };

export function legalIdentity(env: Env = runtimeEnv()): LegalIdentity {
  return {
    name: env.WONDERHOME_LEGAL_NAME?.trim() || DEFAULT_LEGAL_NAME,
    // The page ends the sentence itself.
    address: env.WONDERHOME_LEGAL_ADDRESS?.trim().replace(/[.,\s]+$/, "") || null,
  };
}
