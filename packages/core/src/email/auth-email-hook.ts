import { verifySvixSignature } from "../homesend/email-gateway";
import { translatorFor } from "../i18n/translate";
import { log } from "../observability/logger";
import { authEmailLanguage, authEmails, parseAuthEmailPayload } from "./auth-email";
import type { Mailer, OutgoingMail } from "./mailer";

/** Supabase gives the hook five seconds in all; answer inside that. */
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
 * raw body verifies. A refusal by the mail server is reported back, so sign-up
 * can say so. A mail server that is merely slow is left to finish after the
 * answer (`defer`): an answer past five seconds would fail the sign-up although
 * the email arrives.
 *
 * The key decides which site a call is from: one signed with the test site's
 * links only to the test site, says so in its subject, and reaches only the
 * test recipients (docs/test-environment.md).
 */
export async function handleAuthEmailHook(
  request: Request,
  deps: { secret: string | null; mailer: Mailer | null; origin: string; testSite?: TestSite; defer: (work: () => Promise<unknown>) => void; waitMs?: number },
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
  const sending = Promise.all(mails.map((mail) => mailer.send(mail)));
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
