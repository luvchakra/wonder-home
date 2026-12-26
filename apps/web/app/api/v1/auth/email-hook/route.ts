import { after } from "next/server";

import { authEmailHookSecret, testSiteHookSecret } from "@wonderhome/core/email/auth-email";
import { handleAuthEmailHook } from "@wonderhome/core/email/auth-email-hook";
import { platformMailer } from "@wonderhome/core/email/mailer";
import { siteOrigin } from "@wonderhome/core/notifications/email";
import { testRecipients } from "@wonderhome/core/platform/environment";
import { settledSettingsEnv } from "@wonderhome/core/platform/settings/runtime-env";

/**
 * Where Supabase Auth hands over the sign-up and password-reset emails
 * (docs/auth-email.md). Authenticated by the hook's signature over the raw
 * body, never a session, so it doesn't use `defineRoute`.
 */
export async function POST(request: Request): Promise<Response> {
  const env = await settledSettingsEnv(800);
  return handleAuthEmailHook(request, { secret: authEmailHookSecret(env), mailer: platformMailer(env), origin: siteOrigin(), testSite: { secret: testSiteHookSecret(env), recipients: testRecipients() }, defer: (work) => after(work), waitMs: 3_500 });
}

export const dynamic = "force-dynamic";
