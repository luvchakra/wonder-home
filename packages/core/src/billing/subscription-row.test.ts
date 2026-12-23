import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

// Outside a server render React's `cache` keeps nothing; here one test stands for one request.
const request = vi.hoisted(() => ({ kept: new Map<unknown, unknown>() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (read: () => unknown) => () => {
    if (!request.kept.has(read)) request.kept.set(read, read());
    return request.kept.get(read);
  },
}));

const { offerSubscriptionRow, offeredSubscriptionRow } = await import("./subscription-row");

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
