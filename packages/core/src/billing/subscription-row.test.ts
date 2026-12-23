import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { forgetPlatformData } from "../lib/platform-cache";

// Outside a server render React's `cache` keeps nothing; here one test stands for one request.
const request = vi.hoisted(() => ({ kept: new Map<unknown, unknown>() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (read: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    let kept = request.kept.get(read) as Map<unknown, unknown> | undefined;
    if (!kept) request.kept.set(read, (kept = new Map()));
    // Every cached read here takes one argument at most, compared by identity as React does.
    if (!kept.has(args[0])) kept.set(args[0], read(...args));
    return kept.get(args[0]);
  },
}));

const { offerSubscriptionRow, offeredSubscriptionRow } = await import("./subscription-row");
const { listMemberships } = await import("../identity/households");
const { loadSubscription, may } = await import("./repository");

const row = { plan_key: "family", status: "active", current_period_start: null };

describe("the subscription row handed on within a request", () => {
  it("answers only for the client and household that read it", () => {
    const mine = {} as SupabaseClient;
    offerSubscriptionRow(mine, "h1", row);
    expect(offeredSubscriptionRow(mine, "h1")).toEqual(row);
    expect(offeredSubscriptionRow(mine, "h2")).toBeUndefined();
    expect(offeredSubscriptionRow({} as SupabaseClient, "h1")).toBeUndefined();
  });

  it("tells a household with no subscription from one nobody has read", () => {
    const client = {} as SupabaseClient;
    offerSubscriptionRow(client, "h1", null);
    expect(offeredSubscriptionRow(client, "h1")).toBeNull();
  });

  it("is gone in the next request", () => {
    const client = {} as SupabaseClient;
    offerSubscriptionRow(client, "h1", row);
    request.kept.clear();
    expect(offeredSubscriptionRow(client, "h1")).toBeUndefined();
  });
});

type Plan = typeof row | null;
/** A signed-in member's client: the memberships it may read, the plan as the embed carries it, and the plan as its own table holds it. */
function member(options: { embed?: unknown; own?: Plan; membershipError?: boolean; planError?: boolean; households?: string[] }) {
  const reads: string[] = [];
  const client = {
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-1" } }, error: null }) },
    from(table: string) {
      reads.push(table);
      const answer = () => {
        if (table === "household_members")
          return options.membershipError
            ? { data: null, error: { code: "57014" } }
            : {
                data: (options.households ?? ["h1"]).map((id) => ({
                  id: `m-${id}`, display_name: "A", member_type: "adult",
                  households: { id, name: id, timezone: "Asia/Kolkata", status: "active", owner_member_id: null, key_member_id: null, ...("embed" in options ? { household_subscriptions: options.embed } : {}) },
                  household_roles: [{ role: "admin", created_at: "2026-01-01" }],
                })),
                error: null,
              };
        if (table === "household_subscriptions") return options.planError ? { data: null, error: { code: "57014" } } : { data: options.own ?? null, error: null };
        if (table === "plan_features")
          return { data: [{ plan_key: "free", feature_key: "finance.bills", enabled: false, limit_per_period: null, period: "forever" }, { plan_key: "family", feature_key: "finance.bills", enabled: true, limit_per_period: null, period: "forever" }], error: null };
        return { data: [], error: null };
      };
      const builder: Record<string, unknown> = new Proxy({}, {
        get: (_, name) =>
          name === "then" ? (ok: (value: unknown) => unknown, no: (reason: unknown) => unknown) => Promise.resolve(answer()).then(ok, no)
          : name === "maybeSingle" || name === "single" ? async () => answer()
          : () => builder,
      });
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, reads };
}
const plan = (key: string, status = "active") => ({ plan_key: key, status, current_period_start: null });

describe("what a household's plan allows, when the plan arrives with the membership", () => {
  beforeEach(() => {
    request.kept.clear();
    forgetPlatformData("plan_catalog");
  });

  it.each([["an object", plan("family")], ["a list of one", [plan("family")]]])("allows a paid feature from %s, with no second read of the plan", async (_, embed) => {
    const { client, reads } = member({ embed });
    await listMemberships(client);
    expect((await may(client, "h1", "finance.bills")).allowed).toBe(true);
    expect(reads).not.toContain("household_subscriptions");
  });

  it.each([
    ["the free plan", plan("free")],
    ["no plan at all", null],
    ["an empty list", []],
  ])("refuses a paid feature on %s", async (_, embed) => {
    const { client } = member({ embed });
    await listMemberships(client);
    expect((await may(client, "h1", "finance.bills")).allowed).toBe(false);
  });

  it.each(["active", "past_due", "cancelled", "paused"])("answers the same for a %s plan whether it came with the membership or was read on its own", async (status) => {
    const embedded = member({ embed: plan("family", status) });
    await listMemberships(embedded.client);
    const own = member({ own: plan("family", status) });
    expect(await loadSubscription(embedded.client, "h1")).toEqual(await loadSubscription(own.client, "h1"));
    expect((await loadSubscription(own.client, "h1"))?.status).toBe(status);
  });

  it("reads the plan itself when the membership came without one, and believes that", async () => {
    const { client, reads } = member({ own: plan("family") });
    await listMemberships(client);
    expect((await may(client, "h1", "finance.bills")).allowed).toBe(true);
    expect(reads).toContain("household_subscriptions");
  });

  it("never lends one household's plan to another", async () => {
    const { client } = member({ embed: plan("family"), own: null });
    await listMemberships(client);
    expect((await may(client, "h2", "finance.bills")).allowed).toBe(false);
  });

  it("never lends one person's plan to another person's client in the same request", async () => {
    const paid = member({ embed: plan("family") });
    const free = member({ own: plan("free") });
    await listMemberships(paid.client);
    expect((await may(free.client, "h1", "finance.bills")).allowed).toBe(false);
  });

  it("offers nothing when the memberships could not be read, so the plan is still asked for", async () => {
    const { client, reads } = member({ membershipError: true, own: plan("free") });
    await expect(listMemberships(client)).rejects.toThrow();
    expect((await may(client, "h1", "finance.bills")).allowed).toBe(false);
    expect(reads).toContain("household_subscriptions");
  });

  it("sees a downgrade on the very next request", async () => {
    const before = member({ embed: plan("family") });
    await listMemberships(before.client);
    expect((await may(before.client, "h1", "finance.bills")).allowed).toBe(true);
    request.kept.clear();
    const after = member({ embed: plan("free") });
    await listMemberships(after.client);
    expect((await may(after.client, "h1", "finance.bills")).allowed).toBe(false);
  });
});
