import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { singleRecipient } from "../email/mailer";
import { log } from "../observability/logger";
import { isTestEnvironment } from "./environment";
import { platformStaffEmails } from "./staff-emails";

/**
 * Where WonderHome's emails to its own owner go (owner, 2026-12-27: "if I
 * update the email address there, the recipient should change"). The owner
 * edits the addresses in the WonderApps portal's email page; just before such
 * an email is sent, WonderHome asks the portal for them.
 *
 * Only emails to the platform's staff ask. An email to a member never does,
 * and an address from the portal is a recipient and nothing more: who is a
 * platform admin is still `platform_admins` alone. With no key saved, or no
 * good answer in four seconds, WonderHome's own setting stands
 * (`platformStaffEmails`), so an alert is never lost to the portal being down.
 */

export const PORTAL_EMAILS_URL = "https://wonderapps.biz/api/app-emails";
const PORTAL_TIMEOUT_MS = 4_000;

export type OwnerEmail = "app-broke" | "helper-jobs-stopped" | "ai-key-refused";

type Env = Readonly<Record<string, string | undefined>>;
type Listed = { id: string; category: string; name: string; subject: string; about: string; often: string };

/** The emails whose address the owner may change in the portal. */
const OWNER_EMAILS: readonly (Listed & { id: OwnerEmail })[] = [
  { id: "app-broke", category: "alerts", name: "The app broke", subject: "WonderHome broke: /bills", about: "A screen or a save failed for someone, with where it happened and what went wrong.", often: "At once for each new problem, then at most once a day while it goes on; at most 11 new problems a day" },
  { id: "helper-jobs-stopped", category: "alerts", name: "Helper jobs stopped", subject: "WonderHome's helper jobs on GitHub have stopped", about: "GitHub hasn't run WonderHome's five-minute jobs for over an hour.", often: "When it happens, then at most once a day" },
  { id: "ai-key-refused", category: "alerts", name: "AI key problem", subject: "WonderHome's own Anthropic key is out of credits", about: "The AI provider refuses WonderHome's own key, so families are answered by rules only.", often: "When it starts, then once a day until it is fixed" },
];

/** Listed so the page is complete; these addresses can't be changed there, and nothing is asked before sending. */
const FIXED_EMAILS: readonly (Listed & { fixed: string })[] = [
  { id: "account", category: "signin", name: "Account emails", subject: "Confirm your email address for WonderHome", about: "Confirming an address, setting a new password, a changed password, and deleting an account.", often: "Each time someone does one of these", fixed: "Goes to the address of the account" },
  { id: "family-reminders", category: "messages", name: "Family reminders", subject: "Electricity", about: "Reminders to a member of a home about bills, school, appointments and family plans.", often: "When something is due, if that member has email reminders on", fixed: "Goes to the member's own address; turned on or off in WonderHome under Settings, Notifications" },
  { id: "test-email", category: "messages", name: "Test email", subject: "WonderHome test email", about: "Checks that the mailbox works.", often: "Only when the test button in Platform admin is pressed", fixed: "Goes to the address typed beside the button" },
];

async function askPortal(env: Env, body: unknown, doFetch: typeof fetch): Promise<unknown> {
  const response = await doFetch(PORTAL_EMAILS_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${env.PORTAL_EMAIL_KEY!.trim()}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    // The key goes to this one address and nowhere it might point to.
    redirect: "error",
    signal: AbortSignal.timeout(PORTAL_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`status ${response.status}`);
  return response.json();
}

/** Whether this server may call the portal: it has the key, and is not the test site. */
export const portalReady = (env: Env) => Boolean(env.PORTAL_EMAIL_KEY?.trim()) && !isTestEnvironment(env);
const answerSchema = z.object({ ok: z.literal(true), to: z.array(z.string()).max(20) });

/**
 * The addresses the owner chose for this email, asked just before it is sent
 * (the portal counts each ask as one email). Empty: the owner switched it off.
 * Null: use WonderHome's own setting. One unusable address makes the whole
 * answer unusable, rather than quietly leaving somebody out. Never throws.
 */
export async function portalRecipients(email: OwnerEmail, env: Env, doFetch: typeof fetch = fetch): Promise<string[] | null> {
  if (!portalReady(env)) return null;
  try {
    const answer = answerSchema.parse(await askPortal(env, { send: email }, doFetch));
    const to = answer.to.map(singleRecipient);
    if (to.some((address) => address === null)) throw new Error("address");
    return [...new Set(to as string[])];
  } catch (thrown) {
    log.warn("portal gave no email address", { email, reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["email", "reason"] });
    return null;
  }
}

/**
 * Tells the portal, once a day, which emails WonderHome sends. The addresses
 * are only what it starts from: what the owner typed there wins. Best effort.
 */
export async function listEmailsInPortal(admin: SupabaseClient, env: Env, doFetch: typeof fetch = fetch): Promise<boolean> {
  if (!portalReady(env)) return false;
  try {
    const to = await platformStaffEmails(admin);
    await askPortal(env, { emails: [...OWNER_EMAILS.map((email) => ({ ...email, to })), ...FIXED_EMAILS] }, doFetch);
    return true;
  } catch (thrown) {
    log.warn("emails not listed in the portal", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
    return false;
  }
}
