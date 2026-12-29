import type { SupabaseClient } from "@supabase/supabase-js";

import { platformKey } from "../ai/model-key";
import { platformMailConfig } from "../email/mailer";
import { webPushConfigFromEnv } from "../notifications/web-push";
import { runtimeEnv } from "../platform/settings/runtime-env";
import { syncDueSubscriptions } from "../calendar/subscriptions/sync";
import { keepStoresWarm } from "../homebrain/context-store";
import { sleepDueHouseholds } from "../homebrain/sleep/run";
import { archiveStaleHomeSendItems } from "../homesend/repository";
import { runNeedsYouDeadlines } from "../hometalk/needs-you-run";
import { queueModelReads } from "../homesend/model-unavailable";
import { handOverTickets } from "../feedback/tickets";
import { settledSettingsEnv } from "../platform/settings/runtime-env";
import { runHomeSendTidy } from "../homesend/tidy-run";
import { runTriviaRefill } from "../school/trivia-refill";
import { CLOCK_DRAIN_LIMIT, drainKnowledge } from "../knowledge/facts";
import { deliverPendingWebhooks } from "../webhooks/deliver";
import { runRetentionSweeps } from "./daily";
import { DELIVERY_ORDER, DELIVERY_STEPS, type DeliveryContext } from "./delivery";
import { githubHeartbeats, JOB_STEPS, PartialStepError, recordHeartbeat, type JobStep, type StepSummary } from "./heartbeat";

/**
 * The background jobs the GitHub Actions runner does
 * (`.github/workflows/background-jobs.yml` → `scripts/jobs.mjs` → here), with
 * the same core code the Vercel routes call, straight against the database.
 *
 * Each job is a list of steps. A step runs, then writes its heartbeat, so the
 * Vercel side leaves it alone while it is fresh (`heartbeat.ts`). Steps keep
 * their own claims, so a late, doubled or overlapping run is harmless:
 *
 *  - clock: every 10 minutes. Batches are about twice the delivery clock's,
 *    which ticks every 5 — the same work per hour, in half the runs. Tidy
 *    ("from 04:00 on the household's clock") and Sleep ("2–5 am") are claimed
 *    once per household per local day, so a run that is late, skipped or
 *    doubled neither misses nor repeats a day: the first run inside the window
 *    does it, every later one finds the claim.
 *  - calendar-sync: every 15 minutes, the feeds whose next sync has come
 *    (claimed `for update skip locked`).
 *  - webhooks: hourly, developer webhooks waiting (once a day on Vercel's plan).
 *  - daily: the retention sweeps. Only a carried-out deletion emails anyone: its person.
 *  - delivery (2026-11-23): the five-minute delivery tick — stages, health,
 *    due reminders and their pushes, notices, proposals, stale clears,
 *    senders, the key alert, digests (`delivery.ts`). Dispatched by pg_cron
 *    through the GitHub API (`delivery-clock.yml`), so it runs on time even
 *    though GitHub's own schedule does not. It sends through
 *    `deliverNotification` with the push, mail and WhatsApp keys saved in
 *    Platform admin; without the push keys there it is left to Vercel, so a
 *    reminder never goes out here with less than the site would send.
 *
 * The retry queue stays on Vercel: its WhatsApp replies need the app's HomeTalk.
 */
export const JOBS = {
  delivery: DELIVERY_ORDER,
  clock: ["clock.context-warm", "clock.knowledge", "clock.homesend-archive", "clock.homesend-tidy", "clock.homesend-deadlines", "clock.homebrain-sleep", "clock.trivia-refill"],
  "calendar-sync": ["calendar-sync"],
  webhooks: ["webhooks"],
  daily: ["daily.retention"],
} as const satisfies Record<string, readonly JobStep[]>;

export type JobName = keyof typeof JOBS;

export function isJobName(value: string): value is JobName {
  return Object.hasOwn(JOBS, value);
}

/** Steps that need a model: without the platform key they would run worse than Vercel does, so they are left to Vercel. */
const NEEDS_MODEL: ReadonlySet<JobStep> = new Set(["clock.homesend-tidy", "clock.homebrain-sleep"]);
/** Steps that push to a person: without the VAPID keys saved in Platform admin they are left to Vercel. */
const NEEDS_PUSH: ReadonlySet<JobStep> = new Set(["delivery.health", "delivery.due", "delivery.notices", "delivery.proposals", "delivery.digests"]);
/** Steps that only mail (the key alert): without mail settings saved they are left to Vercel. */
const NEEDS_MAIL: ReadonlySet<JobStep> = new Set(["delivery.key-alert"]);

/** What one step does, counts only. Injected in tests. */
export type StepRunner = (admin: SupabaseClient, now: Date, context: DeliveryContext) => Promise<StepSummary>;

export const STEP_RUNNERS: Record<JobStep, StepRunner> = {
  ...DELIVERY_STEPS,
  "clock.context-warm": async (admin, now) => ({ warmed: await keepStoresWarm(admin, now, 8) }),
  "clock.knowledge": async (admin, now) => {
    const result = await drainKnowledge(admin, { limit: CLOCK_DRAIN_LIMIT * 2, now });
    return { claimed: result.claimed, written: result.written, removed: result.removed, failed: result.failed };
  },
  "clock.homesend-archive": async (admin, now) => ({ archived: await archiveStaleHomeSendItems(admin, { now, limit: 400 }) }),
  "clock.homesend-tidy": async (admin, now) => {
    const result = await runHomeSendTidy(admin, { now, limit: 25 });
    return { ready: result.ready, households: result.households.length, archived: result.households.reduce((sum, h) => sum + h.archived.length, 0) };
  },
  "clock.homesend-deadlines": async (admin, now) => {
    const result = await runNeedsYouDeadlines(admin, { now, limit: 50 });
    // Kept for want of a model (2026-11-21): each queued to be read again, the last 14 days' rules-only readings too.
    const model = await queueModelReads(admin, { now, limit: 100 });
    return { modelMarked: model.marked, modelQueued: model.queued, modelExpired: model.expired, ready: result.ready, defaulted: result.defaulted, expired: result.expired, asked: result.asked, notes: result.notes, setAside: result.setAside, readAgain: result.readAgain, proposalsClosed: result.proposalsClosed };
  },
  "clock.homebrain-sleep": async (admin, now) => ({ slept: (await sleepDueHouseholds(admin, now, 6)).length }),
  // Each refill uses the asking household's own model terms, not the runner's key: not a NEEDS_MODEL step.
  "clock.trivia-refill": async (admin, now) => {
    const result = await runTriviaRefill(admin, { now, limit: 4 });
    return { looked: result.looked, written: result.written, cards: result.cards };
  },
  "calendar-sync": async (admin, now) => {
    const result = await syncDueSubscriptions(admin, { now, limit: 50 });
    return { synced: result.synced, failed: result.failed };
  },
  webhooks: async (admin, now) => {
    // A batch is 50; keep going while batches come back full, at most ten.
    const totals = { delivered: 0, retrying: 0, exhausted: 0, skipped: 0 };
    for (let batch = 0; batch < 10; batch += 1) {
      const outcomes = await deliverPendingWebhooks(admin, now);
      for (const outcome of outcomes) totals[outcome.outcome] += 1;
      if (outcomes.length < 50) break;
    }
    // Messages the WonderApps portal hasn't taken yet, or must forget (16-023). It never fails the webhooks.
    const tickets = await handOverTickets(admin, await settledSettingsEnv(), fetch, now);
    return { ...totals, ticketsSent: tickets.sent, ticketsForgotten: tickets.forgotten, ticketsWaiting: tickets.waiting };
  },
  "daily.retention": async (admin, now) => {
    const result = await runRetentionSweeps(admin, now);
    const cleaned = [result.purge, result.platform, ...(Array.isArray(result.direct) ? result.direct : [])];
    const deleted = result.swept.reduce((sum, row) => sum + row.deleted, 0) + cleaned.reduce((sum, part) => sum + ("marked" in part ? part.marked : 0), 0);
    if (result.partial) throw new PartialStepError(`partial: ${result.swept.filter((row) => row.error).length} tables failed, deletions ${result.deletionsFailed}`);
    return { deleted, deletionsFulfilled: result.deletionsFulfilled, catalogSaved: result.catalog?.saved ?? 0 };
  },
};

export type StepReport = { step: JobStep; state: "done" | "failed" | "left-to-vercel" | "dry-run"; summary?: StepSummary; reason?: string };

export type RunOptions = {
  now?: Date;
  /** Load and plan only: nothing is claimed, written or sent. */
  dryRun?: boolean;
  runUrl?: string;
  runner?: "github" | "manual";
  env?: Record<string, string | undefined>;
  runners?: Partial<Record<JobStep, StepRunner>>;
};

/** Runs one job's steps in order; one step failing never stops the next. */
export async function runJob(admin: SupabaseClient, job: JobName, options: RunOptions = {}): Promise<{ ok: boolean; steps: StepReport[] }> {
  // The saved platform settings (`scripts/jobs.mjs` loads them first), as every model call sees them. WonderHome's AI
  // settings come from there only: the workflow passes no AI secret, and one left behind is ignored (2026-11-21).
  const env = options.env ?? runtimeEnv();
  const hasModel = platformKey(env) !== null;
  const hasPush = webPushConfigFromEnv(env) !== null;
  const hasMail = platformMailConfig(env) !== null;
  const reports: StepReport[] = [];
  const steps: readonly JobStep[] = JOBS[job];
  // Each step's last clean finish, in one read: the notice sweep looks back to it.
  const lastOkAt = options.dryRun ? new Map<JobStep, Date>() : (await githubHeartbeats(admin, steps, options.now ?? new Date())).lastOkAt;
  for (const step of steps) {
    if (NEEDS_MODEL.has(step) && !hasModel) {
      reports.push({ step, state: "left-to-vercel", reason: "no WonderHome AI key saved in Platform admin (or it couldn't be read)" });
      continue;
    }
    if (NEEDS_PUSH.has(step) && !hasPush) {
      reports.push({ step, state: "left-to-vercel", reason: "no push (VAPID) keys saved in Platform admin (or they couldn't be read)" });
      continue;
    }
    if (NEEDS_MAIL.has(step) && !hasMail) {
      reports.push({ step, state: "left-to-vercel", reason: "no mail settings saved in Platform admin (or they couldn't be read)" });
      continue;
    }
    if (options.dryRun) {
      reports.push({ step, state: "dry-run", reason: `would run; Vercel skips it for ${JOB_STEPS[step].staleAfterMinutes} min after` });
      continue;
    }
    // Each step reads the clock when it starts, so a long step before it does not leave it behind.
    const now = options.now ?? new Date();
    const run = options.runners?.[step] ?? STEP_RUNNERS[step];
    try {
      const summary = await run(admin, now, { lastOkAt: lastOkAt.get(step) ?? null });
      await recordHeartbeat(admin, step, { ok: true, summary }, { now: options.now ?? new Date(), runUrl: options.runUrl, runner: options.runner });
      reports.push({ step, state: "done", summary });
    } catch (thrown) {
      const reason = thrown instanceof PartialStepError ? thrown.message : thrown instanceof Error ? thrown.name : "error";
      await recordHeartbeat(admin, step, { ok: false, error: reason }, { now: options.now ?? new Date(), runUrl: options.runUrl, runner: options.runner });
      reports.push({ step, state: "failed", reason });
    }
  }
  return { ok: reports.every((report) => report.state !== "failed"), steps: reports };
}
