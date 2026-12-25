import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { openedByFreshLink, signsInWithPassword } from "@wonderhome/core/security/password-change";

export type PasswordAccount = { id: string; email: string | null; hasPassword: boolean; freshLink: boolean };

/**
 * The signed-in account as setting a password needs it, or null. Asked of the
 * auth server rather than read from the cookie alone, so a session that has
 * been logged out can't be used to set a password.
 */
export async function passwordAccount(supabase: SupabaseClient): Promise<PasswordAccount | null> {
  const [{ data: userData }, { data: claimData }] = await Promise.all([supabase.auth.getUser(), supabase.auth.getClaims()]);
  const user = userData.user;
  if (!user) return null;
  const identities = (user.identities ?? []).map((identity) => identity.provider);
  return {
    id: user.id,
    email: user.email ?? null,
    hasPassword: signsInWithPassword(identities.length ? identities : user.app_metadata?.providers),
    freshLink: openedByFreshLink(claimData?.claims?.amr),
  };
}
