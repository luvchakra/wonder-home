import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { approverFor, mayApproveFor } from "./referral";

type Row = Record<string, unknown>;

/** Rows filtered as the database would, so a role name it never holds finds nobody. */
function database(tables: Record<string, Row[]>): SupabaseClient {
  return {
    from: (table: string) => {
      let rows = tables[table] ?? [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        limit: () => chain,
        eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), chain),
        in: (column: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[column]))), chain),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

const person = (id: string, member_type = "adult", status = "active") => ({ id, household_id: "h", member_type, status, display_name: `${id} Sharma` });
const holds = (member_id: string, role: string, member_type = "adult") => ({ household_id: "h", member_id, role, household_members: person(member_id, member_type) });
const guards = (guardian_member_id: string) => ({ household_id: "h", child_member_id: "asmi", guardian_member_id, household_members: person(guardian_member_id) });
const may = (db: SupabaseClient, approverMemberId: string) => mayApproveFor(db, { householdId: "h", approverMemberId, requesterMemberId: "asmi" });

describe("who OKs a child's request", () => {
  it.each(["head", "administrator"])("is an Admin (%s) when the child has no guardian on record", async (role) => {
    const db = database({ household_roles: [holds("ravi", "adult"), holds("priya", role)], household_members: [person("priya"), person("ravi")] });
    expect(await approverFor(db, "h", "asmi")).toEqual({ memberId: "priya", name: "priya" });
    expect(await may(db, "priya")).toBe(true);
    expect(await may(db, "ravi")).toBe(false);
  });

  it("is the guardian first, and an Admin who is not one may answer too", async () => {
    const db = database({ member_guardians: [guards("ravi")], household_roles: [holds("priya", "head")], household_members: [person("priya"), person("ravi")] });
    expect(await approverFor(db, "h", "asmi")).toMatchObject({ memberId: "ravi" });
    expect(await may(db, "ravi")).toBe(true);
    expect(await may(db, "priya")).toBe(true);
  });

  it("is never the child, someone from another home, or an Admin who has left", async () => {
    const db = database({ household_roles: [holds("asmi", "head"), { ...holds("other", "head"), household_id: "h2" }, holds("gone", "administrator")], household_members: [person("asmi", "child"), person("gone", "adult", "inactive")] });
    expect(await may(db, "asmi")).toBe(false);
    expect(await may(db, "other")).toBe(false);
    expect(await may(db, "gone")).toBe(false);
  });
});
