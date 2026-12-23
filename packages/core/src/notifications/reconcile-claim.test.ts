import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { reconcileHouseholdReminders } from "./reconcile";

/**
 * One pass at a time per household. The stand-in answers the claim the way
 * PostgREST 12.2.8 does: an update filtered by `or` on a column its select
 * leaves out is refused (42703), which silently stopped every pass (2026-12-23).
 */
function database(options: { claimed: boolean; insertError?: boolean; updateError?: boolean }) {
  const calls: string[] = [];
  const from = (table: string) => {
    let verb = "select";
    let filter = "";
    let columns = "";
    const answer = () => {
      calls.push(`${verb} ${table}`);
      if (table !== "notification_reconciliations") return { data: null, error: null };
      if (verb === "insert") return { data: null, error: options.insertError ? { code: "23505" } : null };
      if (verb === "update" && filter) {
        const missing = ["reconciled_at", "next_due_at"].some((column) => filter.includes(column) && !columns.includes(column));
        if (missing || options.updateError) return { data: null, error: { code: "42703" } };
        return { data: options.claimed ? [{ household_id: "h1" }] : [], error: null };
      }
      return { data: null, error: null };
    };
    const builder: Record<string, unknown> = new Proxy({}, {
      get: (_, name) => {
        if (name === "then") return (ok: (value: unknown) => unknown) => Promise.resolve(answer()).then(ok);
        if (name === "maybeSingle") return async () => answer();
        return (value: unknown) => {
          if (name === "update" || name === "insert") verb = name;
          if (name === "or") filter = String(value);
          if (name === "select" && value) columns = String(value);
          return builder;
        };
      },
    });
    return builder;
  };
  return { admin: { from } as unknown as SupabaseClient, calls };
}
const started = (calls: string[]) => calls.includes("select households");

describe("claiming a household's reminder pass", () => {
  it("runs when the claim is taken, asking for every column it filters on", async () => {
    const { admin, calls } = database({ claimed: true });
    await reconcileHouseholdReminders(admin, "h1");
    expect(started(calls)).toBe(true);
    expect(calls).not.toContain("insert notification_reconciliations");
  });

  it("runs for a household that has never had a pass", async () => {
    const { admin, calls } = database({ claimed: false });
    await reconcileHouseholdReminders(admin, "h1");
    expect(started(calls)).toBe(true);
  });

  it.each([
    ["another pass holds it", { claimed: false, insertError: true }],
    ["the claim itself fails", { claimed: true, updateError: true }],
  ])("does nothing when %s", async (_, options) => {
    const { admin, calls } = database(options);
    expect(await reconcileHouseholdReminders(admin, "h1")).toMatchObject({ ran: false });
    expect(started(calls)).toBe(false);
  });

  it("answers that nothing ran, and never throws, when the household is gone", async () => {
    const { admin } = database({ claimed: true });
    expect(await reconcileHouseholdReminders(admin, "h-gone")).toMatchObject({ ran: false });
  });
});
