import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { answerSchoolWork, completeSchoolItem, reopenSchoolItem } from "./repository";

type Row = Record<string, unknown>;

/** One table that filters and updates as PostgREST would, for the filters these writes use. */
function table(row: Row) {
  const from = () => {
    const tests: ((candidate: Row) => boolean)[] = [];
    let patch: Row | null = null;
    const settle = () => {
      const hit = tests.every((test) => test(row));
      if (hit && patch) Object.assign(row, patch);
      return hit ? [row] : [];
    };
    const builder: Record<string, unknown> = {
      select: () => builder,
      update: (values: Row) => ((patch = values), builder),
      eq: (column: string, value: unknown) => (tests.push((candidate) => candidate[column] === value), builder),
      or: (filter: string) => {
        const child = /^status\.eq\.submitted,child_member_id\.neq\.(.+)$/.exec(filter)![1];
        tests.push((candidate) => candidate.status === "submitted" || candidate.child_member_id !== child);
        return builder;
      },
      maybeSingle: async () => ({ data: settle()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: settle(), error: null }),
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const work = (status = "pending", extra: Row = {}): Row => ({ id: "w1", household_id: "h1", child_member_id: "asmi", status, completed_at: null, completion_source: null, ...extra });
const by = (byMemberId: string) => ({ householdId: "h1", itemId: "w1", byMemberId });
const SENT = { completed_at: "2026-12-20T10:00:00Z", completion_source: "member_confirmed" };

describe("school work a child marks done waits for a grown-up (08-037)", () => {
  it("keeps the child's own Done as waiting, and a second one changes nothing", async () => {
    const row = work();
    expect(await completeSchoolItem(table(row), by("asmi"))).toBe("waiting");
    expect(row).toMatchObject({ status: "submitted", completion_source: "member_confirmed" });
    const sentAt = row.completed_at;
    expect(await completeSchoolItem(table(row), by("asmi"))).toBe("waiting");
    expect(row).toMatchObject({ status: "submitted", completed_at: sentAt });
  });

  it("counts a grown-up's own Done at once", async () => {
    const row = work();
    expect(await completeSchoolItem(table(row), by("upasana"))).toBe("done");
    expect(row.status).toBe("done");
  });

  it("takes a grown-up marking sent work done as their yes, keeping the day the child did it", async () => {
    const row = work("submitted", SENT);
    expect(await completeSchoolItem(table(row), by("upasana"))).toBe("done");
    expect(row).toMatchObject({ status: "done", completed_at: SENT.completed_at });
  });

  it("yes makes it done on the child's day; not yet makes it live again; neither touches work not waiting", async () => {
    const yes = work("submitted", SENT);
    await answerSchoolWork(table(yes), { householdId: "h1", itemId: "w1", approve: true });
    expect(yes).toMatchObject({ status: "done", completed_at: SENT.completed_at });
    await answerSchoolWork(table(yes), { householdId: "h1", itemId: "w1", approve: false });
    expect(yes.status).toBe("done");

    const no = work("submitted", SENT);
    await answerSchoolWork(table(no), { householdId: "h1", itemId: "w1", approve: false });
    expect(no).toMatchObject({ status: "pending", completed_at: null, completion_source: null });
  });

  it("lets the child take back only what still waits, and a grown-up either", async () => {
    const waiting = work("submitted", SENT);
    await reopenSchoolItem(table(waiting), by("asmi"));
    expect(waiting.status).toBe("pending");

    const agreed = work("done", SENT);
    await expect(reopenSchoolItem(table(agreed), by("asmi"))).rejects.toThrow("can't be taken back");
    expect(agreed.status).toBe("done");
    await reopenSchoolItem(table(agreed), by("upasana"));
    expect(agreed.status).toBe("pending");
  });
});
