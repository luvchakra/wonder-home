"use server";

import { z } from "zod";

import { recordAuditEvent } from "@wonderhome/core/api/audit";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { authEmailHookSecret, testMail } from "@wonderhome/core/email/auth-email";
import { platformMailConfig, singleRecipient, smtpMailer, type SendFailure } from "@wonderhome/core/email/mailer";
import { siteOrigin } from "@wonderhome/core/notifications/email";
import { outboundAllowed } from "@wonderhome/core/platform/environment";
import { forgetRuntimeEnv, freshRuntimeEnv } from "@wonderhome/core/platform/settings/runtime-env";
import { hitRateLimit, rateLimitMessage } from "@wonderhome/core/security/rate-limit";

import { platformStaff } from "../_lib/platform-staff";

export type EmailTestState = { ok: boolean | null; message: string | null };

const formSchema = z.object({ email: z.string().trim().max(254), kind: z.enum(["mailbox", "sign-in"]) });

const WHY_NOT: Record<SendFailure, string> = {
  login: "the mail server refused the sign-in. Check Mailbox and Mailbox password.",
  sender: "the mail server refused the sender. Check Sender name and Mailbox.",
  rejected: "the mail server signed in, but refused this message or address.",
  unreachable: "the mail server did not answer. Check Mail server and Mail server port.",
};

const no = (message: string): EmailTestState => ({ ok: false, message });

/**
 * The two email tests on Platform admin → Integrations → Email. "mailbox"
 * sends through the saved mailbox; "sign-in" asks Supabase Auth for a real
 * password-reset email, the whole way a person's own request goes. Each says
 * which it tried. Audited without the address.
 */
export async function testEmailAction(_previous: EmailTestState, formData: FormData): Promise<EmailTestState> {
  const staff = await platformStaff("settings.manage");
  if (!staff) return no("Your role can't send test emails.");
  const parsed = formSchema.safeParse({ email: formData.get("email"), kind: formData.get("kind") });
  const to = parsed.success ? singleRecipient(parsed.data.email) : null;
  if (!parsed.success || !to) return no("Enter one email address.");
  const { kind } = parsed.data;

  const admin = adminClientFor(adminGrant.platformAdmin(staff, "send a test email"));
  if (!(await hitRateLimit(admin, "platform.email_test", staff.profileId))) return no(rateLimitMessage("platform.email_test"));

  // The values saved a moment ago are the ones tested.
  forgetRuntimeEnv();
  const env = await freshRuntimeEnv();
  const config = platformMailConfig(env);
  let state: EmailTestState;
  if (!outboundAllowed(to)) {
    state = no("This is the test site: it emails only the addresses on its allow-list (WONDERHOME_TEST_RECIPIENTS).");
  } else if (kind === "mailbox") {
    if (!config) state = no("Not sent: save the mail server, mailbox and mailbox password below first.");
    else {
      const sent = await smtpMailer(config).send(testMail(to, siteOrigin()));
      state = sent.ok
        ? { ok: true, message: `Reminders and invitations: sent to ${to} from ${config.user}. Check spam too.` }
        : no(`Reminders and invitations: ${WHY_NOT[sent.reason]}`);
    }
  } else {
    const throughMailbox = authEmailHookSecret(env) !== null;
    const { error } = await admin.auth.resetPasswordForEmail(to, { redirectTo: `${siteOrigin()}/auth/callback?next=%2Freset-password` });
    state = error
      ? no(error.status === 429 ? "Sign-up and password reset: too many just now. Try again in a minute." : `Sign-up and password reset: not sent (${error.code ?? "unknown"}).`)
      : {
          ok: true,
          message: `Sign-up and password reset: asked for a password-reset email to ${to}, ${throughMailbox ? "sent through this mailbox" : "sent by Supabase's own mail settings, not this mailbox"}. It arrives only if that address has a WonderHome account with this email.`,
        };
  }

  await recordAuditEvent(admin, { householdId: null, eventType: "platform.email_tested", actorProfileId: staff.profileId, metadata: { kind, ok: state.ok } });
  return state;
}
