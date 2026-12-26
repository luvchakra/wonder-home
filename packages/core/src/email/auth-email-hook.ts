import { verifySvixSignature } from "../homesend/email-gateway";
import { translatorFor } from "../i18n/translate";
import { log } from "../observability/logger";
import { authEmailLanguage, authEmails, parseAuthEmailPayload } from "./auth-email";
import { sendPersistently, type Mailer, type OutgoingMail, type SendResult } from "./mailer";

/** A project that calls this address itself gives it five seconds in all; answer inside that. */
export const HOOK_ANSWER_MS = 4_000;

/** The test site, whose Supabase project hands its emails to production under a key of its own. */
export const TEST_SITE_ORIGIN = "https://test.home.wonderapps.biz";

/** `recipients`: who it may email (`testRecipients()`). */
export type TestSite = { secret: string | null; recipients: ReadonlySet<string> };

/** `ann+try1@x.com` is Ann's own mailbox, so an address on the list covers its plus-addresses. */
const mayReceive = (site: TestSite, mail: OutgoingMail) => site.recipients.has(mail.to.toLowerCase()) || site.recipients.has(mail.to.toLowerCase().replace(/\+[^@]*@/, "@"));

const answer = (status: number, message?: string) => Response.json(message ? { error: { http_code: status, message } } : {}, { status });

/**
 * Supabase Auth's Send Email hook. Believed only once its signature over the
 * raw body verifies. It comes through the project's database
 * (`wh.queue_auth_email`), which has already answered the sign-up: Supabase
 * allows five seconds, and a cold server with a slow mail server can take more.
 * So nobody is waiting to hear that an email failed: it is tried again, and a
 * failure that stays is reported (`failed`). A mail server that is merely slow
 * is left to finish after the answer (`defer`).
 *
 * The key decides which site a call is from: one signed with the test site's
 * links only to the test site, says so in its subject, and reaches only the
 * test recipients (docs/test-environment.md).
 */
export async function handleAuthEmailHook(
  request: Request,
  deps: { secret: string | null; mailer: Mailer | null; origin: string; testSite?: TestSite; defer: (work: () => Promise<unknown>) => void; failed: (reason: string) => void; waitMs?: number; retryMs?: readonly number[] },
): Promise<Response> {
  const rawBody = await request.text();
  const headers = { id: request.headers.get("webhook-id"), timestamp: request.headers.get("webhook-timestamp"), signature: request.headers.get("webhook-signature") };
  const signedWith = (secret: string | null | undefined) => Boolean(secret && verifySvixSignature({ headers, rawBody, secret }));
  const testSite = !signedWith(deps.secret) && signedWith(deps.testSite?.secret) ? deps.testSite! : null;
  if (!testSite && !signedWith(deps.secret)) return answer(401, "Not signed by the sign-in service.");

  const payload = parseAuthEmailPayload(rawBody);
  const lang = payload ? authEmailLanguage(payload) : "en";
  const mails = payload ? authEmails(payload, testSite ? TEST_SITE_ORIGIN : deps.origin, await translatorFor(lang), lang) : null;
  if (!mails) {
    log.warn("sign-in email not understood", { kind: payload?.email_data.email_action_type ?? null });
    return answer(422, "This kind of email is not one WonderHome sends.");
  }
  if (!deps.mailer) {
    log.warn("sign-in email not sent: no mailbox is set in Platform admin", {});
    deps.failed("no_mailbox");
    return answer(500, "No mailbox is set.");
  }

  if (testSite) {
    if (!mails.every((mail) => mayReceive(testSite, mail))) {
      log.info("test site's sign-in email held: recipient not allow-listed", {});
      return answer(403, "The test site emails only its testers.");
    }
    for (const mail of mails) mail.subject = `[Test site] ${mail.subject}`;
  }

  const mailer = deps.mailer;
  const sending = Promise.all(mails.map((mail) => sendPersistently(mailer, mail, deps.retryMs))).then((results) => {
    // An address the mail server refuses is the person's to correct, not a fault to report.
    const fault = results.find((result): result is Extract<SendResult, { ok: false }> => !result.ok && result.reason !== "rejected");
    if (fault) deps.failed(fault.reason);
    return results;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deps.waitMs ?? HOOK_ANSWER_MS);
  });
  const results = await Promise.race([sending, slow]);
  clearTimeout(timer);
  if (!results) {
    // The mailer logs the outcome itself.
    deps.defer(() => sending);
    return answer(200);
  }
  return results.every((result) => result.ok) ? answer(200) : answer(500, "The email could not be sent.");
}
