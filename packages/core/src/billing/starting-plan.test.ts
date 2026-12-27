import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reported = vi.hoisted(() => [] as unknown[]);
vi.mock("server-only", () => ({}));
vi.mock("../observability/error-reporter", () => ({ reportError: (error: unknown) => void reported.push(error) }));

const { startOnFreePeriodPlan } = await import("./starting-plan");

const HOME = "0b9f3c0e-6f1e-4c39-9a53-0a4c3f1f2a11";
const OPEN = new Date("2027-03-31T12:00:00+05:30");

function client(answer: () => Promise<{ error: { code: string } | null }>) {
  const written: { table: string; row: Record<string, unknown> }[] = [];
  const supabase = {
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        written.push({ table, row });
        return answer();
      },
    }),
  } as unknown as SupabaseClient;
  return { supabase, written };
}

beforeEach(() => void (reported.length = 0));

describe("what a new home starts on", () => {
  it("is Pro on the last free day", async () => {
    const { supabase, written } = client(async () => ({ error: null }));
    await startOnFreePeriodPlan(supabase, HOME, OPEN);
    expect(written).toEqual([{ table: "household_subscriptions", row: expect.objectContaining({ household_id: HOME, plan_key: "pro", status: "active" }) }]);
  });

  it("is left on Free once the free period is over", async () => {
    const { supabase, written } = client(async () => ({ error: null }));
    await startOnFreePeriodPlan(supabase, HOME, new Date("2027-04-01T00:00:00+05:30"));
    expect(written).toEqual([]);
  });

  it("stays on Free, quietly, when Pro has to be paid for", async () => {
    const { supabase } = client(async () => ({ error: { code: "42501" } }));
    await startOnFreePeriodPlan(supabase, HOME, OPEN);
    expect(reported).toEqual([]);
  });

  it("never costs anybody their new home, and a fault is heard of", async () => {
    await startOnFreePeriodPlan(client(async () => ({ error: { code: "57014" } })).supabase, HOME, OPEN);
    await startOnFreePeriodPlan(client(async () => Promise.reject(new Error("network"))).supabase, HOME, OPEN);
    expect(reported).toHaveLength(2);
  });
});
