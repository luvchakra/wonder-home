"use server";

import { z } from "zod";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { createIsolatedClient } from "@wonderhome/core/db/isolated";
import { createClient } from "@wonderhome/core/db/server";
import { listMemberships } from "@wonderhome/core/identity/households";
import { log } from "@wonderhome/core/observability/logger";
import { hitRateLimit } from "@wonderhome/core/security/rate-limit";

import { tellAccount } from "../_lib/account-mail";
import { memberLocale, visitorLocale } from "../_lib/entry-locale";
import { passwordAccount } from "../_lib/password-account";
import type { PasswordChangeState } from "../_lib/password-change-state";

const schema = z.object({
  current: z.string().min(1).max(200),
  password: z.string().min(8).max(200),
  confirm: z.string().max(200),
});

/**
 * Changes the signed-in person's own password, on proof of the current one
 * (HUB-18). Supabase signs their other devices out.
 *
 * The current password is checked on a throwaway client, so a wrong one never
 * disturbs the session, and passed on so Supabase checks it again where the
 * project asks for that ("Require current password when updating").
 */
export async function changePasswordAction(_previous: PasswordChangeState, formData: FormData): Promise<PasswordChangeState> {
  const parsed = schema.safeParse({ current: formData.get("current"), password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { code: field === "current" ? "wrong" : field === "password" ? "short" : "mismatch" };
  }
  const { current, password, confirm } = parsed.data;
  if (password !== confirm) return { code: "mismatch" };
  if (password === current) return { code: "same" };

  try {
    const supabase = await createClient();
    const account = await passwordAccount(supabase);
    if (!account?.email || !account.hasPassword) return { code: "failed" };

    // Without a limit this is a place to guess the password from inside an open session.
    if (!(await hitRateLimit(adminClientFor(adminGrant.signedRequest("supabase-auth", "count tries at the current password")), "auth.password_change", account.id))) return { code: "limited" };

    const check = createIsolatedClient();
    const { error: wrong } = await check.auth.signInWithPassword({ email: account.email, password: current });
    if (wrong) return { code: wrong.status === 429 ? "limited" : wrong.code === "invalid_credentials" ? "wrong" : "failed" };
    await check.auth.signOut({ scope: "local" }).catch(() => undefined);

    const { error } = await supabase.auth.updateUser({ password, current_password: current });
    if (error) {
      log.warn("password change rejected", { reason: error.code ?? "unknown" });
      return { code: error.code === "same_password" ? "same" : error.code === "weak_password" ? "short" : "failed" };
    }
    const [membership] = await listMemberships(supabase).catch(() => []);
    const { t, language } = membership ? await memberLocale(membership) : await visitorLocale();
    tellAccount(account.email, { kind: "password_changed" }, { t, lang: language });
    return { done: true };
  } catch {
    log.warn("password change unavailable", { event: "password_change_unavailable", allow: ["event"] });
    return { code: "failed" };
  }
}
