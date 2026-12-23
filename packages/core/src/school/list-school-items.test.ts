import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { listSchoolItems } from "./repository";

type Row = Record<string, unknown>;

function client(rows: Row[]) {
  let reads = 0;
  const from = () => {
    reads += 1;
    const tests: ((row: Row) => boolean)[] = [];
    const builder: Record<string, unknown> = {
      select: () => builder,
      order: () => builder,
      eq: (column: string, value: unknown) => (tests.push((row) => row[column] === value), builder),
      in: (column: string, values: unknown[]) => (tests.push((row) => values.includes(row[column])), builder),
      gte: (column: string, value: string) => (tests.push((row) => String(row[column] ?? "") >= value), builder),
      lte: (column: string, value: string) => (tests.push((row) => row[column] !== null && String(row[column]) <= value), builder),
      then: (resolve: (value: unknown) => void) => resolve({ data: rows.filter((row) => tests.every((test) => test(row))), error: null }),
    };
    return builder;
  };
  return { supabase: { from } as unknown as SupabaseClient, reads: () => reads };
}

const item = (id: string, status: string, due_at: string | null, updated_at: string) => ({ id, household_id: "h1", child_member_id: "c1", kind: "homework", title: id, status, due_at, updated_at });

const ROWS = [
  item("old-open", "pending", "2025-01-01T00:00:00Z", "2025-01-01T00:00:00Z"),
  item("undated", "in_progress", null, "2025-01-01T00:00:00Z"),
  item("missed", "missed", "2025-02-01T00:00:00Z", "2025-02-01T00:00:00Z"),
  item("done-long-ago", "done", "2025-01-02T00:00:00Z", "2025-01-02T00:00:00Z"),
  item("done-yesterday", "done", "2026-12-24T00:00:00Z", "2026-12-22T00:00:00Z"),
];

describe("listSchoolItems", () => {
  it("keeps everything open however old, and finished work only since the day asked for, in due order", async () => {
    const { supabase, reads } = client(ROWS);
    const found = await listSchoolItems(supabase, "h1", { finishedSince: new Date("2026-12-01T00:00:00Z") });
    expect(found.map((entry) => entry.id)).toEqual(["old-open", "missed", "done-yesterday", "undated"]);
    expect(reads()).toBe(2);
  });

  it("reads everything in one go when no day is given", async () => {
    const { supabase, reads } = client(ROWS);
    expect(await listSchoolItems(supabase, "h1")).toHaveLength(5);
    expect(reads()).toBe(1);
  });
});
