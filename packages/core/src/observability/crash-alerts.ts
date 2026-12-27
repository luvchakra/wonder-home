import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { renderEmailLayout } from "../email/layout";
import { escapeHtml, platformMailer, type Mailer } from "../email/mailer";
import { dateTimeFormat } from "../lib/intl";
import { siteOrigin } from "../notifications/email";
import { isHostedProduction } from "../platform/environment";
import { settledSettingsEnv } from "../platform/settings/runtime-env";
import { VERCEL_LOGS_URL } from "../platform/overview";
import { portalRecipients } from "../platform/owner-emails";
import { platformStaffEmails, staffEmailsFromVariable } from "../platform/staff-emails";
import { setErrorReporter } from "./error-reporter";
import { log } from "./logger";

/**
 * Crash alerts (owner, 2026-12-24): when the live app breaks, the platform's
 * owner is emailed, instead of finding out from a family.
 *
 * What counts: an exception nobody handled. A screen or action that threw
 * (`onRequestError`, `apps/web/instrumentation.ts`), an API route or a save
 * that ended in "Something went wrong" (`error-reporter.ts`), and a screen that
 * broke in the browser (`/api/v1/security/crash`). Refusals, missing pages and
 * redirects are ordinary traffic. The site being down altogether can't be told
 * from inside it: `.github/workflows/site-watch.yml` watches from outside.
 *
 * One email per kind of crash (where + what), again at most once a day while
 * it goes on, and at most a few a day in all. The record is a row per kind in
 * `platform_job_heartbeats` (step `crash.server.<id>`; service role only): there
 * `last_ok_at` is when the owner was last told and `last_error_at` when it was
 * last seen. With the database down, each server tells once from memory.
 *
 * Nothing of a household is sent or kept: the route's pattern, never the
 * address with its ids; the error's type and code; and its words only where
 * the JavaScript engine wrote them, with anything quoted taken out. An error's
 * own message can carry what somebody typed.
 */

export type CrashKind = "server" | "browser" | "watch";
export type Crash = {
  kind: CrashKind;
  /** The route's pattern (`/bills/[id]`) or the part of the app (`meals`). */
  where: string;
  /** The error's type, with its code or the engine's own words when safe. */
  what: string;
  /** What the person's screen showed as "Reference", when it showed one. */
  reference: string | null;
};

const TABLE = "platform_job_heartbeats";
export const RETELL_CRASH_MS = 24 * 60 * 60_000;
/** Emails a day for new kinds. Browser crashes have their own allowance, so a noisy one never hides the server's. */
export const MAX_CRASH_EMAILS_A_DAY: Record<CrashKind, number> = { server: 8, browser: 3, watch: 2 };
/** The same crash again within this on one server is not even counted: a loop must not become a write per request. */
const QUIET_MS = 60_000;
const KEEP_MS = 60 * 24 * 60 * 60_000;

type ErrorLike = { name?: unknown; message?: unknown; code?: unknown; digest?: unknown };

/** Not a crash: Next's own signals, a person who closed the page, and a tab left open across a deployment. */
export function isOrdinary(thrown: unknown): boolean {
  const error = (thrown ?? {}) as ErrorLike;
  const digest = typeof error.digest === "string" ? error.digest : "";
  if (/^(NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT)/.test(digest)) return true;
  const name = typeof error.name === "string" ? error.name : "";
  if (["AbortError", "ResponseAborted", "ChunkLoadError"].includes(name)) return true;
  const message = typeof error.message === "string" ? error.message : "";
  if (error.code === "ECONNRESET" && message === "aborted") return true;
  return /^Failed to find Server Action|^Loading (CSS )?chunk .* failed|^Failed to load chunk/.test(message);
}

/** Types whose message the JavaScript engine writes; any other message may quote a person. */
const ENGINE_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError"]);

export function whatBroke(thrown: unknown): string {
  const error = (thrown ?? {}) as ErrorLike;
  const name = typeof error.name === "string" && /^[A-Za-z][\w.]{0,40}$/.test(error.name) ? error.name : "Error";
  const code = typeof error.code === "string" && /^[A-Z0-9_]{3,40}$/.test(error.code) ? ` (${error.code})` : "";
  if (typeof error.message !== "string") return `${name}${code}`;
  // Our own "createBill failed: 23514": a function's name and the database's code, nothing else.
  if (/^[A-Za-z][A-Za-z ]{0,40} failed: [A-Z0-9]{3,12}$/.test(error.message)) return error.message;
  if (!ENGINE_ERRORS.has(name)) return `${name}${code}`;
  const words = error.message
    .split("\n")[0]!
    // "(reading 'map')" names a property in our code; everything else in quotes goes.
    .replace(/\(reading '([\w$]{1,40})'\)/g, "(reading $1)")
    .replace(/(["'`]).*\1/g, "…")
    .replace(/\S*(?:@|:\/\/)\S*/g, "…")
    .replace(/\d+/g, "#")
    .replace(/[^\x20-\x7e…]/g, "")
    .slice(0, 120)
    .trim();
  return `${name}${code}${words ? `: ${words}` : ""}`;
}

/** An address as its pattern: no query, and any part that isn't a plain word of ours is hidden. */
export function whereOf(path: string): string {
  const parts = path
    .split(/[?#]/)[0]!
    .split("/")
    .filter((part) => part && !/^\(.*\)$/.test(part) && part !== "page" && part !== "route")
    .slice(0, 12)
    .map((part) => (/^(?:[a-z]+(?:-[a-z]+)*|v\d|\[[\w.]+\])$/.test(part) && part.length <= 40 ? part : ":id"));
  return `/${parts.join("/")}`;
}

function idOf(crash: Crash): string {
  return `crash.${crash.kind}.${createHash("sha256").update(`${crash.where}|${crash.what}`).digest("hex").slice(0, 16)}`;
}

const when = (at: Date) => `${dateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(at)} IST`;

export function crashMail(crash: Crash, seen: { count: number; since: Date }, origin: string, now: Date): { subject: string; text: string; html: string } {
  const again = seen.count > 1;
  const headline =
    crash.kind === "watch" ? "WonderHome's helper jobs on GitHub have stopped" : `${again ? "WonderHome is still breaking" : "WonderHome broke"}: ${crash.where}`;
  const lines =
    crash.kind === "watch"
      ? [
          "GitHub has not run WonderHome's five-minute jobs for over an hour. Reminders still go out: the site has taken them over.",
          "Until GitHub is back, nothing checks from outside that the site is up.",
          "Usually GitHub itself is having trouble and it comes back alone. If this arrives again tomorrow, tell Claude: \"GitHub jobs have stopped\".",
        ]
      : [
          crash.kind === "browser" ? "A screen stopped working in someone's browser. They saw \"Something went wrong\"." : "Something failed that WonderHome did not expect, and whoever was using it was stopped.",
          `Where: ${crash.where}`,
          `What: ${crash.what}`,
          again ? `Seen at least ${seen.count} times since ${when(seen.since)}, last at ${when(now)}.` : `When: ${when(now)}`,
          ...(crash.reference ? [`Reference: ${crash.reference}`] : []),
          "To get it fixed, forward this to Claude or paste it into the WonderHome project.",
          "The full error is in Vercel's logs, which keep about an hour.",
          "You'll hear about this one again at most once a day, and only if it keeps happening.",
        ];
  const button = crash.kind === "watch" ? { label: "See the runs", href: "https://github.com/luvchakra/wonder-home/actions" } : { label: "Open the logs", href: VERCEL_LOGS_URL };
  const { html, text } = renderEmailLayout({
    origin,
    bodyHtml: `<h1 style="margin:0 0 12px;font-size:20px;">${escapeHtml(headline)}</h1>${lines.map((line) => `<p style="margin:0 0 10px;">${escapeHtml(line)}</p>`).join("")}`,
    bodyText: [headline, "", ...lines].join("\n"),
    reason: "You are getting this because you are a WonderHome platform owner or operator.",
    links: [button],
  });
  return { subject: headline, text, html };
}

export type CrashOutcome = "told" | "counted" | "held" | "unsent";
export type CrashDeps = { admin: SupabaseClient; mailer: Mailer | null; env: Readonly<Record<string, string | undefined>>; now: Date };

const lastSeen = new Map<string, number>();
/** This server's last email sent without the database's record. */
let toldWithoutRecord = Number.NEGATIVE_INFINITY;
let knownStaff: string[] = [];

/** For tests: a server that has just started. */
export function forgetCrashes(): void {
  lastSeen.clear();
  toldWithoutRecord = Number.NEGATIVE_INFINITY;
  knownStaff = [];
}

/** WonderHome's own list of who hears: the platform's staff, or the last known of them with the database down. */
async function ownStaff(deps: CrashDeps): Promise<string[]> {
  const asked = await platformStaffEmails(deps.admin).catch(() => []);
  if (asked.length > 0) knownStaff = asked;
  return asked.length > 0 ? asked : knownStaff.length > 0 ? knownStaff : staffEmailsFromVariable(deps.env);
}

async function send(crash: Crash, seen: { count: number; since: Date }, deps: CrashDeps): Promise<boolean> {
  if (!deps.mailer) return false;
  const chosen = await portalRecipients(crash.kind === "watch" ? "helper-jobs-stopped" : "app-broke", deps.env);
  // Switched off in the portal: dealt with, so it isn't tried again on the next request.
  if (chosen?.length === 0) return true;
  const to = chosen ?? (await ownStaff(deps));
  const mail = crashMail(crash, seen, siteOrigin(deps.env), deps.now);
  const sent = await Promise.all(to.map(async (email) => (await deps.mailer!.send({ to: email, ...mail })).ok));
  return sent.includes(true);
}

/** Records a crash and tells the owner when it is new, or a day has passed. Never throws. */
export async function raiseCrash(crash: Crash, deps: CrashDeps): Promise<CrashOutcome> {
  const step = idOf(crash);
  const at = deps.now.getTime();
  if (at - (lastSeen.get(step) ?? Number.NEGATIVE_INFINITY) < QUIET_MS) return "counted";
  if (lastSeen.size > 500) lastSeen.clear();
  lastSeen.set(step, at);
  try {
    return await record(crash, step, deps);
  } catch (thrown) {
    log.warn("crash alert not recorded", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
    // The database is what's down, or part of it: tell once from here rather than not at all.
    if (at - toldWithoutRecord < RETELL_CRASH_MS) return "held";
    toldWithoutRecord = at;
    const ok = await send(crash, { count: 1, since: deps.now }, deps).catch(() => false);
    if (!ok) toldWithoutRecord = Number.NEGATIVE_INFINITY;
    return ok ? "told" : "unsent";
  }
}

type Row = { last_ok_at: string | null; summary: { count?: unknown; since?: unknown } | null };

async function record(crash: Crash, step: string, deps: CrashDeps): Promise<CrashOutcome> {
  const { admin, now } = deps;
  const iso = now.toISOString();
  const read = await admin.from(TABLE).select("last_ok_at, summary").eq("step", step).maybeSingle();
  if (read.error) throw new Error("read");
  const row = read.data as Row | null;
  const toldAt = row?.last_ok_at ?? null;
  const count = (typeof row?.summary?.count === "number" ? row.summary.count : 0) + 1;
  const since = typeof row?.summary?.since === "string" ? row.summary.since : iso;

  let due = !toldAt || now.getTime() - Date.parse(toldAt) >= RETELL_CRASH_MS;
  if (due) {
    const { count: today, error } = await admin
      .from(TABLE)
      .select("step", { count: "exact", head: true })
      .like("step", `crash.${crash.kind}.%`)
      .gte("last_ok_at", new Date(now.getTime() - RETELL_CRASH_MS).toISOString());
    if (error) throw new Error("count");
    due = (today ?? 0) < MAX_CRASH_EMAILS_A_DAY[crash.kind];
  }

  const values = {
    runner: "vercel",
    last_error_at: iso,
    last_error: `${crash.where} · ${crash.what}`.slice(0, 200),
    summary: { count, since },
    updated_at: iso,
    ...(due ? { last_ok_at: iso } : {}),
  };
  // Claimed before sending, so two servers meeting the same crash never both send.
  if (!row) {
    const { error } = await admin.from(TABLE).insert({ step, ...values });
    if (error?.code === "23505") return "counted";
    if (error) throw new Error("insert");
    // A new kind is rare: a good moment to drop the ones not seen for two months.
    await admin.from(TABLE).delete().like("step", "crash.%").lt("last_error_at", new Date(now.getTime() - KEEP_MS).toISOString());
  } else {
    const update = admin.from(TABLE).update(values).eq("step", step);
    const { data, error } = await (due ? (toldAt ? update.eq("last_ok_at", toldAt) : update.is("last_ok_at", null)) : update).select("step");
    if (error) throw new Error("update");
    if ((data ?? []).length === 0) return "counted";
  }
  if (!due) return toldAt ? "counted" : "held";
  if (await send(crash, { count, since: new Date(since) }, deps).catch(() => false)) return "told";
  // Nobody could be emailed: the next time it happens tries again.
  await admin.from(TABLE).update({ last_ok_at: toldAt }).eq("step", step);
  return "unsent";
}

type Shared = { raise: ((crash: Crash) => void) | null };
/** On `globalThis`, like the reporter: set by the server's start, used from every route's own module graph. */
const SHARED_KEY = Symbol.for("wonderhome.crash-alerts");
const shared = ((globalThis as unknown as Record<symbol, Shared | undefined>)[SHARED_KEY] ??= { raise: null });

/** Hands a crash to the alerts. Does nothing anywhere but the live site. */
export function crashed(crash: Crash): void {
  shared.raise?.(crash);
}

/** The same, from whatever was thrown; ordinary traffic is left out. */
export function crashedWith(thrown: unknown, where: string, reference: string | null, kind: CrashKind = "server"): void {
  if (!isOrdinary(thrown)) crashed({ kind, where, what: whatBroke(thrown), reference });
}

/**
 * Server start, live site only: from here every unhandled failure is told.
 * `schedule` runs the work after the response (`after()`), so a person who has
 * just met an error never also waits for an email to be sent.
 */
export function enableCrashAlerts(options: { admin: () => SupabaseClient; schedule: (task: () => Promise<void>) => void; env?: Readonly<Record<string, string | undefined>> }): void {
  if (!isHostedProduction(options.env)) return;
  shared.raise = (crash) => {
    const task = async () => {
      try {
        const env = await settledSettingsEnv();
        const outcome = await raiseCrash(crash, { admin: options.admin(), mailer: platformMailer(env), env, now: new Date() });
        if (outcome === "unsent") log.warn("crash alert not sent", { kind: crash.kind, allow: ["kind"] });
      } catch (thrown) {
        // An alert's own failure never becomes the request's.
        log.warn("crash alert failed", { reason: thrown instanceof Error ? thrown.name : "unknown", allow: ["reason"] });
      }
    };
    try {
      options.schedule(task);
    } catch {
      // Outside a request there is nothing to run after.
      void task();
    }
  };
  setErrorReporter((report) => {
    const { path, area } = (report.context ?? {}) as { path?: unknown; area?: unknown };
    crashedWith(report.cause, typeof path === "string" ? whereOf(path) : typeof area === "string" ? area : "somewhere", report.requestId ?? null);
  });
}

/** GitHub's jobs quiet for this long means the outside watch has stopped too. */
export const WATCH_QUIET_MS = 60 * 60_000;

/** The delivery tick's look at GitHub: worked before, and quiet for over an hour. */
export function noteWatchStopped(lastRuns: Iterable<Date>, now: Date): void {
  const latest = Math.max(...[...lastRuns].map((date) => date.getTime()));
  if (Number.isFinite(latest) && now.getTime() - latest > WATCH_QUIET_MS) crashed({ kind: "watch", where: "GitHub", what: "jobs stopped", reference: null });
}
