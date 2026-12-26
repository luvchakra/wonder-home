import { randomBytes, randomUUID } from "node:crypto";

import { createTransport } from "nodemailer";

import { log } from "../observability/logger";
import { outboundAllowed } from "../platform/environment";
import { runtimeEnv } from "../platform/settings/runtime-env";
import { brand, rebrand } from "../brand/identity";
import { brandedArtOf } from "./inline-art";

/**
 * WonderHome's own outgoing email, behind a provider-neutral seam.
 *
 * SMTP is the one implementation: the owner chose the GoDaddy mailbox
 * connect@wonderapps.biz on 2026-10-18. Like every other integration here it
 * is inert until a deployment sets it up — `platformMailConfig` returning
 * `null` is what "not configured" looks like end to end, and a screen then
 * offers nothing that would claim to send. The credentials live only in the
 * deployment's environment, never in the repository:
 *
 *   WONDERHOME_SMTP_HOST       e.g. smtpout.secureserver.net (GoDaddy)
 *   WONDERHOME_SMTP_PORT       465 (implicit TLS, the default) or 587 (STARTTLS)
 *   WONDERHOME_SMTP_USER       the mailbox, e.g. connect@wonderapps.biz
 *   WONDERHOME_SMTP_PASSWORD   the mailbox password
 *   WONDERHOME_SMTP_FROM       optional; defaults to "WonderHome <user>"
 */

export type MailConfig = { host: string; port: number; secure: boolean; user: string; password: string; from: string };

export function platformMailConfig(env: Record<string, string | undefined> = runtimeEnv()): MailConfig | null {
  const host = env.WONDERHOME_SMTP_HOST?.trim();
  const user = env.WONDERHOME_SMTP_USER?.trim();
  const password = env.WONDERHOME_SMTP_PASSWORD;
  if (!host || !user || !password) return null;
  const port = Number(env.WONDERHOME_SMTP_PORT?.trim() || 465);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port, secure: port === 465, user, password, from: senderOf(env.WONDERHOME_SMTP_FROM, user) };
}

/**
 * Who mail says it is from. The setting is labelled "Sender name", so a plain
 * name is one: it goes with the mailbox's own address. Passed on as it was, a
 * name alone left the message with no sender and the server refused every one
 * (2026-12-25).
 */
function senderOf(saved: string | undefined, user: string): string {
  const value = rebrand(saved?.trim() ?? "");
  if (!value) return `${/^[\w ]+$/.test(brand().name) ? brand().name : `"${brand().name}"`} <${user}>`;
  if (/<[^\s@<>]+@[^\s@<>]+>$/.test(value) || singleRecipient(value)) return value;
  const name = value.replace(/[\r\n"\\<>]/g, " ").replace(/\s+/g, " ").trim();
  return `"${name || brand().name}" <${user}>`;
}

export type OutgoingMail = { to: string; subject: string; text: string; html: string; headers?: Record<string, string> };

export type SendResult = { ok: true } | { ok: false; reason: SendFailure };

/**
 * `rejected` is about the one address written to; `login` and `sender` are our
 * own settings, so they never count against the person (`email-health.ts`).
 */
export type SendFailure = "rejected" | "unreachable" | "login" | "sender";

function failureOf(error: unknown): { reason: SendFailure; code: number | null } {
  const { code, command, responseCode } = error as { code?: unknown; command?: unknown; responseCode?: unknown };
  const reply = typeof responseCode === "number" ? responseCode : null;
  if (code === "EAUTH") return { reason: "login", code: reply };
  if (reply !== null && command === "MAIL FROM") return { reason: "sender", code: reply };
  return { reason: reply === null ? "unreachable" : "rejected", code: reply };
}

export type Mailer = { send(mail: OutgoingMail): Promise<SendResult> };

/**
 * A subject no earlier email has. Gmail files a second email with the same
 * subject under the first and folds away what they share, button included, so
 * a second reset link opened as an empty message (HUB-35, 2026-12-26).
 */
export function freshSubject(subject: string): string {
  return `${subject} (#${randomBytes(2).toString("hex")})`;
}

/**
 * Sends, and tries again when the mail server couldn't be reached or turned
 * the login away for a moment. For an email nobody is waiting on a screen for:
 * one about a deletion was lost for good that way (2026-12-26).
 */
export async function sendPersistently(mailer: Mailer, mail: OutgoingMail, waitsMs: readonly number[] = [2_000, 8_000]): Promise<SendResult> {
  let result = await mailer.send(mail);
  for (const wait of waitsMs) {
    if (result.ok || result.reason === "rejected") break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    result = await mailer.send(mail);
  }
  return result;
}

/** An SMTP mailer. Never throws: a failure is a closed word, never the server's prose. */
export function smtpMailer(config: MailConfig): Mailer {
  const transport = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    // Nothing a message carries may make the transport read a file or a URL.
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(mail) {
      // A test server mails only the addresses on its allow-list (docs/test-environment.md).
      if (!outboundAllowed(mail.to)) {
        log.info("email held: test environment, recipient not allow-listed", {});
        return { ok: false, reason: "rejected" };
      }
      try {
        // The one place every email leaves from, so the saved name is put in here (`brand/identity.ts`).
        const html = brand().saved.name ? rebrandHtml(mail.html) : mail.html;
        // Asks Gmail to keep two emails with one subject apart (`freshSubject`), a reminder's plain title included.
        const headers = { "X-Entity-Ref-ID": randomUUID(), ...mail.headers };
        const info = await transport.sendMail({ from: config.from, to: mail.to, subject: rebrand(mail.subject), text: rebrand(mail.text), html, attachments: await brandedArtOf(html), headers });
        // A server can take the message and still refuse the one recipient;
        // that is a rejection, never "sent".
        const refused = Array.isArray(info?.rejected) && info.rejected.length > 0;
        // What the mail server said, without the address or its prose: the
        // id it gave the message and its reply code, so "it never arrived"
        // can be followed into the provider's own logs.
        log.info(refused ? "email refused" : "email accepted", { messageId: typeof info?.messageId === "string" ? info.messageId : null, code: replyCode(info?.response) });
        return refused ? { ok: false, reason: "rejected" } : { ok: true };
      } catch (error) {
        const failure = failureOf(error);
        log.warn("email not sent", failure);
        return { ok: false, reason: failure.reason };
      } finally {
        // Say goodbye to the server after each message, as WonderJobs' mailer does on the same
        // GoDaddy mailbox: a serverless function may be frozen before an idle connection is closed.
        transport.close();
      }
    },
  };
}

/** The three-digit reply code at the start of an SMTP response, or null. */
function replyCode(response: unknown): number | null {
  const match = typeof response === "string" ? /^(\d{3})\b/.exec(response) : null;
  return match ? Number(match[1]) : null;
}

/** The deployment's mailer, or null when no mail is configured. */
export function platformMailer(env: Record<string, string | undefined> = runtimeEnv()): Mailer | null {
  const config = platformMailConfig(env);
  return config ? smtpMailer(config) : null;
}

/** The name as it is written in markup; the links and pictures around it never contain the product's spelling. */
function rebrandHtml(html: string): string {
  return html.replace(/WonderHome(?![A-Z])/g, () => escapeHtml(brand().name));
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text made safe to place in an HTML email. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character]!);
}

/** A plain address a person typed, as one recipient — never a list, a display name or a header injection. */
export function singleRecipient(address: string): string | null {
  const trimmed = address.trim();
  return /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/.test(trimmed) && trimmed.length <= 254 ? trimmed : null;
}
