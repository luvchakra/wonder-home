import { verifySvixSignature } from "../homesend/email-gateway";
import { translatorFor } from "../i18n/translate";
import { log } from "../observability/logger";
import { authEmailLanguage, authEmails, parseAuthEmailPayload } from "./auth-email";
import type { Mailer } from "./mailer";

/** Supabase gives the hook five seconds in all; answer inside that. */
export const HOOK_ANSWER_MS = 4_000;

const answer = (status: number, message?: string) => Response.json(message ? { error: { http_code: status, message } } : {}, { status });

/**
 * Supabase Auth's Send Email hook. Believed only once its signature over the
 * raw body verifies. A refusal by the mail server is reported back, so sign-up
 * can say so. A mail server that is merely slow is left to finish after the
 * answer (`defer`): an answer past five seconds would fail the sign-up although
 * the email arrives.
 */
export async function handleAuthEmailHook(
  request: Request,
  deps: { secret: string | null; mailer: Mailer | null; origin: string; defer: (work: () => Promise<unknown>) => void; waitMs?: number },
): Promise<Response> {
  const rawBody = await request.text();
  const headers = { id: request.headers.get("webhook-id"), timestamp: request.headers.get("webhook-timestamp"), signature: request.headers.get("webhook-signature") };
  if (!deps.secret || !verifySvixSignature({ headers, rawBody, secret: deps.secret })) return answer(401, "Not signed by the sign-in service.");

  const payload = parseAuthEmailPayload(rawBody);
  const lang = payload ? authEmailLanguage(payload) : "en";
  const mails = payload ? authEmails(payload, deps.origin, await translatorFor(lang), lang) : null;
  if (!mails) {
    log.warn("sign-in email not understood", { kind: payload?.email_data.email_action_type ?? null });
    return answer(422, "This kind of email is not one WonderHome sends.");
  }
  if (!deps.mailer) {
    log.warn("sign-in email not sent: no mailbox is set in Platform admin", {});
    return answer(500, "No mailbox is set.");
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
