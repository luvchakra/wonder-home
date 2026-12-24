import type { SupabaseClient } from "@supabase/supabase-js";

import { platformAdminsFromEnv } from "./admins-variable";

/**
 * Who hears when WonderHome itself has a problem: the platform's active
 * owners and operators, by the email they sign in with. Service role only.
 */
export async function platformStaffEmails(admin: SupabaseClient): Promise<string[]> {
  const { data: staff } = await admin.from("platform_admins").select("profile_id").eq("status", "active").in("role", ["owner", "operator"]).limit(20);
  const emails = await Promise.all(
    ((staff ?? []) as { profile_id: string }[]).map(async (row) => {
      const { data } = await admin.auth.admin.getUserById(row.profile_id).catch(() => ({ data: null }));
      return data?.user?.email ?? null;
    }),
  );
  return emails.filter((email): email is string => Boolean(email));
}

/** The same people from the deployment's own variable, for when the database can't be asked. */
export function staffEmailsFromVariable(env?: Readonly<Record<string, string | undefined>>): string[] {
  return [...platformAdminsFromEnv(env).entries].filter(([, role]) => role !== "support").map(([email]) => email);
}
