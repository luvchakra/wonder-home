import { beforeEach, describe, expect, it, vi } from "vitest";

const inventory = vi.hoisted(() => ({ adjustListEntry: vi.fn(), retireConsumable: vi.fn() }));
vi.mock("../commerce/inventory", async (original) => ({ ...(await original<object>()), adjustListEntry: inventory.adjustListEntry }));
vi.mock("../commerce/repository", async (original) => ({ ...(await original<object>()), retireConsumable: inventory.retireConsumable }));

import { ApiError } from "../api/errors";
import { memoryDatabase } from "../notifications/test-support";
import { executeIntent, undoExecuted, type ExecutionContext } from "./executor";

/** Undo takes back only what the turn did, and says so when it could not (HOME-67). */
const NOW = new Date("2026-09-23T04:30:00Z");
const day = (on_date: string, available: boolean, reason: string | null = null) => ({ household_id: "h1", member_id: "m-sunita", on_date, available, reason });
const setup = (rows: ReturnType<typeof day>[]) => {
  const db = memoryDatabase({ availability_exceptions: rows });
  const context = { supabase: db.client, householdId: "h1", actorMemberId: "m-priya", timezone: "Asia/Kolkata", now: NOW, members: [{ id: "m-sunita", displayName: "Sunita", memberType: "helper" }] } as unknown as ExecutionContext;
  const away = () => executeIntent({ kind: "inform", action: "record_absence", target: { kind: "member", reference: "Sunita" }, parameters: { memberId: "m-sunita", when: "friday", whenResolved: { date: "2026-09-24", endDate: "2026-09-25", precision: "range" } }, confidence: 1 } as never, context);
  const undo = (result: unknown) => undoExecuted({ actionId: "a1", actionType: "record_absence", result: result as Record<string, unknown> }, context);
  const stored = () => db.tables.availability_exceptions!.map((row) => [row.on_date, row.available, row.reason]);
  return { away, undo, stored };
};

describe("undoing leave noted in HomeTalk", () => {
  it("leaves the day as it was before, not marked as an extra day", async () => {
    const { away, undo, stored } = setup([]);
    const done = await away();
    expect(done.ok).toBe(true);
    expect(stored()).toHaveLength(2);
    expect((await undo((done as { result?: unknown }).result)).ok).toBe(true);
    expect(stored()).toEqual([]);
  });

  it("keeps leave that was already on record, and an extra day comes back", async () => {
    const before = [day("2026-09-24", false, "Village festival"), day("2026-09-25", true, "Swapped with Monday")];
    const { away, undo, stored } = setup(before);
    const done = await away();
    expect(stored()).toContainEqual(["2026-09-24", false, "Village festival"]);
    expect(stored()).toContainEqual(["2026-09-25", false, null]);
    await undo((done as { result?: unknown }).result);
    expect(stored().sort()).toEqual([["2026-09-24", false, "Village festival"], ["2026-09-25", true, "Swapped with Monday"]]);
  });
});

describe("undoing what was put on the shopping list", () => {
  const result = { items: [{ name: "Milk", consumableId: "c1", alreadyTracked: true, delta: { quantity: 1, unit: "l" }, created: true }, { name: "Eggs", consumableId: "c2", created: true, delta: { quantity: 6, unit: "unit" } }] };
  const undo = () => undoExecuted({ actionId: "a1", actionType: "add_to_list", result }, { supabase: {}, householdId: "h1", actorMemberId: "m", timezone: "UTC", now: NOW, members: [] } as unknown as ExecutionContext);
  beforeEach(() => {
    inventory.adjustListEntry.mockReset().mockResolvedValue({});
    inventory.retireConsumable.mockReset().mockResolvedValue(undefined);
  });

  it("names the one that would not come off instead of calling it done", async () => {
    inventory.adjustListEntry.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("the list change failed: 57014"));
    const undone = await undo();
    expect(undone).toMatchObject({ ok: false });
    expect((undone as { reason: string }).reason).toMatch(/Took \*\*Milk\*\* off, but I could not take \*\*Eggs\*\* back off/);
  });

  it("is done when the item is already off the list", async () => {
    inventory.adjustListEntry.mockRejectedValue(ApiError.conflict("That is no longer on the list."));
    expect(await undo()).toMatchObject({ ok: true });
  });
});
