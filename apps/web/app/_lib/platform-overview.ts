import "server-only";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { countNewFeedback } from "@wonderhome/core/feedback/repository";
import { countStuckTickets } from "@wonderhome/core/feedback/tickets";
import type { PlatformAdmin } from "@wonderhome/core/platform/admin";
import { parseHomeSendDecisions, parseNothingWaits, type HomeSendDecisionMetrics, type NothingWaitsMetrics } from "@wonderhome/core/homesend/metrics";
import { parseOverview, type AdvisorSignal, type OverviewSnapshot } from "@wonderhome/core/platform/overview";

import { advisorCounts } from "./platform-performance";

/**
 * The Overview's platform-wide aggregates, kept per server for a minute
 * ("platform data is cached per server with a TTL"). Safe to share between
 * staff: counts only, no household id, name or content, and every caller has
 * passed the staff check before asking. Nothing household-scoped is cached.
 */
const TTL_MS = 60_000;

export type OverviewData = { snapshot: OverviewSnapshot | null; advisor: AdvisorSignal | null; nothingWaits: NothingWaitsMetrics | null; decisions: HomeSendDecisionMetrics | null; unreadFeedback: number | null; stuckTickets: number | null };

let kept: { at: number; value: Promise<OverviewData> } | null = null;

async function load(staff: PlatformAdmin): Promise<OverviewData> {
  const snapshot = (async () => {
    try {
      const admin = adminClientFor(adminGrant.platformAdmin(staff, "read the platform overview aggregates"));
      const { data, error } = await admin.rpc("platform_overview", { p_staff_profile_id: staff.profileId });
      return error ? null : parseOverview(data);
    } catch {
      return null;
    }
  })();
  // "Nothing waits" (2026-11-14): its own aggregate function; "not measured" while it is missing.
  const nothingWaits = (async () => {
    try {
      const admin = adminClientFor(adminGrant.platformAdmin(staff, "read the nothing-waits aggregates"));
      const { data, error } = await admin.rpc("platform_nothing_waits", { p_staff_profile_id: staff.profileId });
      return error ? null : parseNothingWaits(data);
    } catch {
      return null;
    }
  })();
  // HomeSend's decisions (14-085): decided by AI, learned rule applied, new kinds seen; "not measured" while missing.
  const decisions = (async () => {
    try {
      const admin = adminClientFor(adminGrant.platformAdmin(staff, "read the HomeSend decision aggregates"));
      const { data, error } = await admin.rpc("platform_homesend_decisions", { p_staff_profile_id: staff.profileId });
      return error ? null : parseHomeSendDecisions(data);
    } catch {
      return null;
    }
  })();
  const advisor = advisorCounts()
    .then((a): AdvisorSignal => ({ source: a.source === "live" ? "live" : "baseline", gated: a.gated, accepted: a.accepted }))
    .catch(() => null);
  // Feedback nobody has looked at yet (16-015).
  const unreadFeedback = countNewFeedback(adminClientFor(adminGrant.platformAdmin(staff, "count new feedback")), staff).catch(() => null);
  const stuckTickets = countStuckTickets(adminClientFor(adminGrant.platformAdmin(staff, "count messages with no customer ticket"))).catch(() => null);
  const [s, a, n, d, f, k] = await Promise.all([snapshot, advisor, nothingWaits, decisions, unreadFeedback, stuckTickets]);
  return { snapshot: s, advisor: a, nothingWaits: n, decisions: d, unreadFeedback: f, stuckTickets: k };
}

/** The aggregates, at most a minute old. A failed read is not kept, so the next request tries again. */
export function platformOverview(staff: PlatformAdmin, now = Date.now()): Promise<OverviewData> {
  if (kept && now - kept.at < TTL_MS) return kept.value;
  const value = load(staff);
  kept = { at: now, value };
  void value.then((v) => {
    if (!v.snapshot && kept?.value === value) kept = null;
  });
  return value;
}
