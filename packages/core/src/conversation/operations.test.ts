import { beforeEach, describe, expect, it, vi } from "vitest";

import { memoryDatabase } from "../notifications/test-support";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Wave 4 §9, §10, §11, §12 — what HomeTalk actually writes for several
 * things at once, a reminder, a meal, and a correction of something already
 * done. The domain services are stubbed; what is asserted is which of them
 * were called, with what, and what the household is told.
 */

const commerce = vi.hoisted(() => ({
  listConsumables: vi.fn(),
  createConsumable: vi.fn(),
  retireConsumable: vi.fn(),
}));
const inventory = vi.hoisted(() => ({ listGroceries: vi.fn(), adjustListEntry: vi.fn(), changeStock: vi.fn(), markBought: vi.fn() }));
const meals = vi.hoisted(() => ({ createMeal: vi.fn(), attachIngredients: vi.fn() }));
const allergies = vi.hoisted(() => ({ listAllergyRules: vi.fn(), recipeIngredientNames: vi.fn() }));
const helpers = vi.hoisted(() => ({ recordAvailabilityException: vi.fn(), removeAvailabilityException: vi.fn() }));
const school = vi.hoisted(() => ({ completeSchoolItem: vi.fn(), updateSchoolItem: vi.fn(), listSchoolItems: vi.fn() }));
const home = vi.hoisted(() => ({ createServiceRequest: vi.fn() }));
const family = vi.hoisted(() => ({ createEvent: vi.fn() }));

vi.mock("../commerce/repository", () => commerce);
vi.mock("../commerce/inventory", () => inventory);
vi.mock("../meals/repository", () => meals);
vi.mock("../meals/allergy-repository", () => allergies);
vi.mock("../household/helpers-repository", () => helpers);
vi.mock("../school/repository", () => school);
vi.mock("../home/repository", () => home);
vi.mock("../family/repository", () => family);

import { canExecute, executeIntent, type ExecutionContext } from "./executor";
import type { HouseholdIntent } from "./intent";
import { focusFromResult } from "./references";
import { unchangedResult } from "./repository";
import { reconcileHomeSend } from "../homebrain/intake/reconcile";

// Wednesday 23 September 2026, 10:00 in Kolkata.
const NOW = new Date("2026-09-23T04:30:00Z");

const consumable = (id: string, name: string) => ({
  id,
  name,
  category: "grocery",
  petId: null,
  unit: "item",
  typicalQuantity: 1,
  daysPerUnit: null,
  evidenceBasis: null,
  lastPurchasedOn: null,
  lastPurchasedQuantity: null,
});

/** A Groceries item as the list reads it: base-unit amounts, null when unknown. */
const grocery = (id: string, name: string, over: { unit?: string; toBuy?: { quantity: number; unit: string } | null; stock?: { quantity: number; unit: string } | null } = {}) => ({
  id,
  name,
  category: "grocery",
  unit: over.unit ?? "pcs",
  step: null,
  lowLevel: null,
  storage: null,
  note: null,
  aliases: [],
  imageUrl: null,
  imagePath: null,
  lastPurchasedOn: null,
  stock: over.stock ? { ...over.stock, confirmedAt: NOW.toISOString(), confirmedBy: null, source: "stated", version: 1, useBy: null, useByBasis: null } : null,
  toBuy: over.toBuy ? { ...over.toBuy, entryId: `e-${id}`, version: 1, source: "manual", mealId: null } : null,
});

const intent = (over: Partial<HouseholdIntent>): HouseholdIntent => ({
  action: "add_to_list",
  actorMemberId: "m-priya",
  target: { kind: "list", reference: "groceries" },
  parameters: {},
  confidence: 0.9,
  channel: "text",
  utterance: "",
  ...over,
});

/** A service-role client that records the one insert/update a reminder makes. */
function fakeAdmin() {
  const writes: { table: string; op: string; row: Record<string, unknown> }[] = [];
  const client = {
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        writes.push({ table, op: "insert", row });
        return { select: () => ({ single: async () => ({ data: { id: "n-1" }, error: null }) }) };
      },
      update: (row: Record<string, unknown>) => {
        writes.push({ table, op: "update", row });
        const chain = { eq: () => chain, then: (resolve: (value: { error: null }) => void) => resolve({ error: null }) };
        return chain;
      },
    }),
  };
  return { client: client as unknown as SupabaseClient, writes };
}

/** Nobody's days are on record yet. */
const noLeave = () => ({ supabase: memoryDatabase({ availability_exceptions: [] }).client });

const context = (over: Partial<ExecutionContext> = {}): ExecutionContext => ({
  supabase: fakeAdmin().client,
  householdId: "hh-1",
  actorMemberId: "m-priya",
  members: [{ id: "m-sunita", displayName: "Sunita", memberType: "helper" }],
  timezone: "Asia/Kolkata",
  now: NOW,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  commerce.listConsumables.mockResolvedValue([]);
  allergies.listAllergyRules.mockResolvedValue([]);
  allergies.recipeIngredientNames.mockResolvedValue([]);
  let next = 0;
  commerce.createConsumable.mockImplementation(async () => ({ id: `c-${(next += 1)}` }));
  commerce.retireConsumable.mockResolvedValue(undefined);
  inventory.listGroceries.mockResolvedValue([]);
  // The list's own arithmetic is the database's; here an add lands as exactly what was added.
  inventory.adjustListEntry.mockImplementation(async (_supabase: unknown, change: { amount?: { quantity: number; unit: string } }) => ({
    before: 0,
    after: change.amount?.quantity ?? 0,
    unit: change.amount?.unit ?? "pcs",
    version: 1,
    clamped: false,
    replayed: false,
    conflict: false,
    entryId: "e-new",
  }));
});

describe("several things at once (§10): each item on its own", () => {
  it("adds each, and says exactly what was added", async () => {
    const done = await executeIntent(intent({ parameters: { items: ["milk", "bananas"] } }), context());
    expect(commerce.createConsumable).toHaveBeenCalledTimes(2);
    expect(inventory.adjustListEntry).toHaveBeenCalledTimes(2);
    expect(done.ok && done.text).toMatch(/^Added to the \[shopping list\]\(\/groceries\?view=to-buy\):\n- \*\*Milk\*\* \(1 pc\)\n- \*\*Bananas\*\* \(1 pc\)/);
    expect(done.ok && focusFromResult("add_to_list", done.result, NOW.toISOString()).map((entity) => entity.label)).toEqual(["Milk", "Bananas"]);
  });

  it("one already on the list never hides the other — and is not added twice", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-milk", "Milk", { unit: "l", toBuy: { quantity: 1000, unit: "ml" } })]);
    const done = await executeIntent(intent({ parameters: { items: ["milk", "bananas"] } }), context());
    expect(commerce.createConsumable).toHaveBeenCalledTimes(1);
    expect(inventory.adjustListEntry).toHaveBeenCalledTimes(1);
    expect(done.ok && done.text).toMatch(/Added \*\*Bananas\*\* \(1 pc\).*\*\*Milk\*\* is already on the .*\(1 L\)/);
    expect(done.ok && unchangedResult(done.result)).toBe(false);
  });

  it("nothing written is \"nothing to change\", never \"done\" (§12)", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-milk", "Milk", { unit: "l", toBuy: { quantity: 1000, unit: "ml" } })]);
    const done = await executeIntent(intent({ parameters: { item: "milk" } }), context());
    expect(commerce.createConsumable).not.toHaveBeenCalled();
    expect(inventory.adjustListEntry).not.toHaveBeenCalled();
    expect(done.ok && done.text).toMatch(/already on the .*nothing to add/);
    expect(done.ok && unchangedResult(done.result)).toBe(true);
  });

  it("\"that's enough\" to how much more leaves the list as it is, and says so (the owner, 2026-10-26)", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-oil", "Coconut oil", { unit: "bottle", toBuy: { quantity: 1, unit: "bottle" } })]);
    const done = await executeIntent(intent({ parameters: { item: "coconut oil", keepAsIs: true } }), context());
    expect(inventory.adjustListEntry).not.toHaveBeenCalled();
    expect(done.ok && done.text).toBe("Okay, I've left the [shopping list](/groceries?view=to-buy) as it is. **Coconut oil** is on it (1 bottle).");
    expect(done.ok && unchangedResult(done.result)).toBe(true);
  });

  it("\"none\" for a new item makes nothing and adds nothing", async () => {
    const done = await executeIntent(intent({ parameters: { item: "coconut oil", keepAsIs: true } }), context());
    expect(commerce.createConsumable).not.toHaveBeenCalled();
    expect(inventory.adjustListEntry).not.toHaveBeenCalled();
    expect(done.ok && done.text).toBe("Okay, I've left the [shopping list](/groceries?view=to-buy) as it is. I've not added **Coconut oil**.");
  });

  it("the answer to how much more adds that much on top (the owner, 2026-10-26)", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-oil", "Coconut oil", { unit: "l", toBuy: { quantity: 1000, unit: "ml" } })]);
    inventory.adjustListEntry.mockResolvedValueOnce({ before: 1000, after: 3000, unit: "ml", version: 2, clamped: false, replayed: false, conflict: false, entryId: "e-oil" });
    const done = await executeIntent(intent({ parameters: { item: "2 litres coconut oil" } }), context());
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-oil", kind: "add", amount: { quantity: 2000, unit: "ml" } }));
    expect(done.ok && done.text).toBe("Added **Coconut oil** (+2 L, now 3 L) to the [shopping list](/groceries?view=to-buy).");
  });

  it("\"add 6 more\" adds six to what is listed, never replaces it (Groceries §5.2)", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-eggs", "Eggs", { toBuy: { quantity: 6, unit: "pcs" } })]);
    inventory.adjustListEntry.mockResolvedValueOnce({ before: 6, after: 12, unit: "pcs", version: 2, clamped: false, replayed: false, conflict: false, entryId: "e-c-eggs" });
    const done = await executeIntent(intent({ parameters: { item: "6 more eggs" } }), context());
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-eggs", kind: "add", amount: { quantity: 6, unit: "pcs" } }));
    expect(done.ok && done.text).toBe("Added **Eggs** (+6 pcs, now 12 pcs) to the [shopping list](/groceries?view=to-buy).");
  });

  // The owner on WhatsApp, 2026-10-26: "2 of each" for milk, eggs and bread
  // added "+2 ml, now 2.502 L" and "+24 pcs, now 32 pcs". A bare number is
  // read by the item's practical unit (25-037), never the one it is stored in.
  describe("a number with no unit is the item's practical amount (25-037)", () => {
    const kitchen = () => [
      grocery("c-milk", "Milk", { unit: "ml", toBuy: { quantity: 2500, unit: "ml" } }),
      grocery("c-eggs", "Eggs, Brown", { unit: "dozen", toBuy: { quantity: 8, unit: "pcs" } }),
      grocery("c-bread", "Bread, White", { unit: "loaf", toBuy: { quantity: 1, unit: "loaf" } }),
      grocery("c-rice", "Rice", { unit: "kg" }),
      grocery("c-oil", "Sunflower oil", { unit: "l" }),
    ];
    // The list's arithmetic, as the database does it: what was there plus what was added, in base units.
    const onTheList = (items: ReturnType<typeof kitchen>) =>
      inventory.adjustListEntry.mockImplementation(async (_supabase: unknown, change: { itemId: string; amount: { quantity: number; unit: string } }) => {
        const before = items.find((item) => item.id === change.itemId)?.toBuy?.quantity ?? 0;
        return { before, after: before + change.amount.quantity, unit: change.amount.unit, version: 2, clamped: false, replayed: false, conflict: false, entryId: `e-${change.itemId}` };
      });

    it("\"2 of each\" for milk, eggs and bread is +2 L, +2 pcs and +2 loaves", async () => {
      const items = kitchen();
      inventory.listGroceries.mockResolvedValue(items);
      onTheList(items);
      const done = await executeIntent(intent({ parameters: { items: ["2 milk", "2 eggs", "2 bread"] } }), context());
      expect(done.ok && done.text).toBe(
        "Added to the [shopping list](/groceries?view=to-buy):\n- **Milk** (+2 L, now 4.5 L)\n- **Eggs, Brown** (+2 pcs, now 10 pcs)\n- **Bread, White** (+2 loaves, now 3 loaves)",
      );
    });

    it.each([
      ["2 milk", "c-milk", { quantity: 2000, unit: "ml" }],
      ["3 eggs", "c-eggs", { quantity: 3, unit: "pcs" }],
      ["2 rice", "c-rice", { quantity: 2000, unit: "g" }],
      ["1 oil", "c-oil", { quantity: 1000, unit: "ml" }],
      // An explicit unit always wins.
      ["2 dozen eggs", "c-eggs", { quantity: 24, unit: "pcs" }],
      ["500 ml milk", "c-milk", { quantity: 500, unit: "ml" }],
      ["500 g rice", "c-rice", { quantity: 500, unit: "g" }],
    ])("\"%s\" adds exactly that", async (said, itemId, amount) => {
      const items = kitchen();
      inventory.listGroceries.mockResolvedValue(items);
      onTheList(items);
      await executeIntent(intent({ parameters: { item: said } }), context());
      expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId, kind: "add", amount }));
    });

    it("\"we have 10 eggs\" is 10 pcs at home, not 10 dozen", async () => {
      inventory.listGroceries.mockResolvedValue(kitchen());
      inventory.changeStock.mockResolvedValue({ before: null, after: 10, unit: "pcs", version: 1, clamped: false, replayed: false, conflict: false });
      await executeIntent(intent({ action: "set_stock", parameters: { item: "10 eggs" } }), context());
      expect(inventory.changeStock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-eggs", kind: "set", amount: { quantity: 10, unit: "pcs" } }));
    });

    it("a number past anything bought at once is never written", async () => {
      inventory.listGroceries.mockResolvedValue(kitchen());
      const done = await executeIntent(intent({ parameters: { item: "2000 milk" } }), context());
      expect(inventory.adjustListEntry).not.toHaveBeenCalled();
      expect(done.ok).toBe(false);
    });
  });

  it("\"make sure we have everything\" leaves off what is confirmed at home, and says what it checked", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-pasta", "Pasta", { unit: "g", stock: { quantity: 500, unit: "g" } })]);
    const done = await executeIntent(intent({ parameters: { items: ["pasta", "tomatoes", "basil"], forMeal: "Tomato pasta" } }), context());
    expect(done.ok && done.text).toMatch(/^For tomato pasta, I checked what is at home and on the list\./);
    expect(done.ok && done.text).toMatch(/Added to the .*:\n- \*\*Tomatoes\*\* \(1 pc\)\n- \*\*Basil\*\* \(1 pc\)\n\*\*Pasta\*\* is already at home\./);
  });

  it("can be carried out with one item or several, and not with none", () => {
    expect(canExecute(intent({ parameters: { items: ["milk", "bananas"] } }))).toBe(true);
    expect(canExecute(intent({ parameters: { items: [] } }))).toBe(false);
  });
});

describe("a reminder (§10): real, to the speaker only, held until its time", () => {
  it("is a notification addressed to the speaker, scheduled in the household's timezone", async () => {
    const admin = fakeAdmin();
    const done = await executeIntent(
      intent({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { what: "buy milk and bananas", when: "tomorrow" } }),
      context({ admin: admin.client }),
    );
    expect(done.ok && done.text).toMatch(/I will remind you tomorrow \(Thu 24 Sep\) at 9am to \*\*buy milk and bananas\*\*/);
    const insert = admin.writes.find((write) => write.op === "insert")!;
    expect(insert.table).toBe("notifications");
    expect(insert.row).toMatchObject({ recipient_member_id: "m-priya", type: "action", title: "Reminder: Buy milk and bananas" });
    // 09:00 in Kolkata is 03:30 UTC.
    expect(insert.row.scheduled_for).toBe("2026-09-24T03:30:00.000Z");
  });

  it("a part of the day starts at its window, and a said time wins", async () => {
    const admin = fakeAdmin();
    await executeIntent(intent({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { what: "pack the kit", when: "tomorrow after school" } }), context({ admin: admin.client }));
    await executeIntent(intent({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { what: "call the plumber", when: "friday", time: "6pm" } }), context({ admin: admin.client }));
    const [afterSchool, sixPm] = admin.writes.filter((write) => write.op === "insert").map((write) => write.row.scheduled_for);
    expect(afterSchool).toBe("2026-09-24T10:00:00.000Z");
    expect(sixPm).toBe("2026-09-25T12:30:00.000Z");
  });

  it("without the service client it says it could not, and claims nothing", async () => {
    const done = await executeIntent(intent({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { what: "x", when: "tomorrow" } }), context());
    expect(done.ok).toBe(false);
  });
});

describe("a meal (§11): on the real plan, with its recipe's ingredients", () => {
  it("plans it through the Meals service and copies the recipe on", async () => {
    meals.createMeal.mockResolvedValue({ id: "meal-1" });
    meals.attachIngredients.mockResolvedValue({ attached: 4 });
    const done = await executeIntent(
      intent({
        action: "plan_meal",
        target: { kind: "outcome", reference: "meals" },
        parameters: { what: "pasta", mealName: "Tomato pasta", recipeId: "r-1", slot: "dinner", window: "tonight", windowResolved: { date: "2026-09-23", label: "tonight (Wed 23 Sep)" } },
      }),
      context(),
    );
    expect(meals.createMeal).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: "Tomato pasta", slot: "dinner", onDate: "2026-09-23", recipeId: "r-1", readyBy: "2026-09-23T14:30:00.000Z" }));
    expect(meals.attachIngredients).toHaveBeenCalledWith(expect.anything(), "hh-1", "meal-1", "r-1");
    expect(done.ok && done.text).toMatch(/^Planned \*\*Tomato pasta\*\* for dinner tonight/);
    expect(done.ok && focusFromResult("plan_meal", done.result, NOW.toISOString())).toEqual([expect.objectContaining({ entityType: "meal", entityId: "meal-1" })]);
  });

  it("with no recipe on record, it says it does not know what the meal needs", async () => {
    meals.createMeal.mockResolvedValue({ id: "meal-2" });
    const done = await executeIntent(
      intent({ action: "plan_meal", target: { kind: "outcome", reference: "meals" }, parameters: { what: "khichdi", slot: "dinner", whenResolved: { date: "2026-09-24", label: "tomorrow (Thu 24 Sep)" } } }),
      context(),
    );
    expect(meals.attachIngredients).not.toHaveBeenCalled();
    expect(done.ok && done.text).toMatch(/no recipe for it on record/);
  });
});

describe("a planned dish someone must not eat (HOME-20): the write checks for itself", () => {
  const pulao = (allergy?: unknown) =>
    intent({
      action: "plan_meal",
      target: { kind: "outcome", reference: "meals" },
      parameters: { mealName: "Pulao", recipeId: "r-1", slot: "dinner", windowResolved: { date: "2026-09-23", label: "tonight (Wed 23 Sep)" }, ...(allergy ? { allergy } : {}) },
    });
  beforeEach(() => {
    meals.createMeal.mockResolvedValue({ id: "meal-1" });
    meals.attachIngredients.mockResolvedValue({ attached: 2 });
    allergies.listAllergyRules.mockResolvedValue([{ name: "Meera", food: "nuts" }]);
    allergies.recipeIngredientNames.mockResolvedValue(["Rice", "Cashews"]);
  });

  it("plans nothing without a yes to exactly this, and says who and why", async () => {
    const done = await executeIntent(pulao(), context());
    expect(done).toMatchObject({ ok: false, sayAsIs: true, reason: expect.stringContaining("not safe for Meera (nuts: Cashews)") });
    expect((await executeIntent(pulao({ key: "Meera|egg|Eggs" }), context())).ok).toBe(false);
    expect(meals.createMeal).not.toHaveBeenCalled();
  });

  it("plans it once that is what was agreed to", async () => {
    expect((await executeIntent(pulao({ key: "Meera|nuts|Cashews" }), context())).ok).toBe(true);
    expect(meals.createMeal).toHaveBeenCalledTimes(1);
  });

  it("names nobody and no allergy over WhatsApp", async () => {
    const done = await executeIntent(pulao(), context({ surface: "whatsapp" }));
    expect(!done.ok && done.reason).toMatch(/not safe for someone at home/);
    expect(!done.ok && done.reason).not.toMatch(/Meera|nuts|Cashews/);
  });

  it("plans nothing when the allergies cannot be read", async () => {
    allergies.listAllergyRules.mockRejectedValue(new Error("down"));
    expect(await executeIntent(pulao(), context())).toMatchObject({ ok: false, reason: expect.stringContaining("couldn't check") });
    expect(meals.createMeal).not.toHaveBeenCalled();
  });
});

describe("correcting something already done (§9): undo through its own service, then the corrected one", () => {
  it("\"not milk, almond milk\" takes milk off and adds almond milk — both said", async () => {
    const done = await executeIntent(
      intent({ parameters: { item: "almond milk", corrects: { actionId: "a-1", actionType: "add_to_list", result: { consumableId: "c-milk", name: "Milk" } } } }),
      context(),
    );
    expect(commerce.retireConsumable).toHaveBeenCalledWith(expect.anything(), { id: "c-milk", householdId: "hh-1" });
    expect(commerce.createConsumable).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: "Almond milk" }));
    expect(done.ok && done.text).toMatch(/^Took \*\*Milk\*\* back off the .* Added \*\*Almond milk\*\*/);
    expect(done.ok && done.result.corrected).toBe("a-1");
  });

  it("what HomeTalk put on the list comes back off by the amount it added", async () => {
    await executeIntent(
      intent({ parameters: { item: "almond milk", corrects: { actionId: "a-1", actionType: "add_to_list", result: { items: [{ name: "Milk", consumableId: "c-milk", created: false, delta: { quantity: 1000, unit: "ml" } }] } } } }),
      context(),
    );
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-milk", kind: "subtract", amount: { quantity: 1000, unit: "ml" } }));
    expect(commerce.retireConsumable).not.toHaveBeenCalled();
  });

  it("what was on the list before HomeTalk touched it is never taken off", async () => {
    await executeIntent(
      intent({ parameters: { item: "almond milk", corrects: { actionId: "a-1", actionType: "add_to_list", result: { items: [{ name: "Milk", consumableId: "c-milk", alreadyTracked: true }, { name: "Bread", consumableId: "c-bread", alreadyTracked: false }] } } } }),
      context(),
    );
    expect(commerce.retireConsumable).toHaveBeenCalledTimes(1);
    expect(commerce.retireConsumable).toHaveBeenCalledWith(expect.anything(), { id: "c-bread", householdId: "hh-1" });
  });

  it("\"no, I meant Manan\" frees the first person's day before marking the second", async () => {
    helpers.recordAvailabilityException.mockResolvedValue(undefined);
    const done = await executeIntent(
      intent({
        action: "record_absence",
        target: { kind: "member", reference: "sunita" },
        parameters: { when: "tomorrow", corrects: { actionId: "a-2", actionType: "record_absence", result: { memberId: "m-asmi", memberName: "Asmi", onDate: "2026-09-24" } } },
      }),
      context(noLeave()),
    );
    // Taken off, not turned into an extra day (HOME-67).
    expect(helpers.removeAvailabilityException.mock.calls[0]![1]).toMatchObject({ memberId: "m-asmi", onDate: "2026-09-24" });
    expect(helpers.recordAvailabilityException.mock.calls[0]![1]).toMatchObject({ memberId: "m-sunita", available: false });
    expect(done.ok && done.text).toMatch(/^\*\*Asmi\*\* is no longer marked away .* Noted — \*\*Sunita\*\* is away/);
  });

  it("what it cannot undo from here, it leaves exactly as it was", async () => {
    const done = await executeIntent(
      intent({ action: "plan_meal", target: { kind: "outcome", reference: "meals" }, parameters: { what: "pasta", whenResolved: { date: "2026-09-25" }, corrects: { actionId: "a-3", actionType: "plan_meal", result: { mealId: "meal-1" } } } }),
      context(),
    );
    expect(done.ok).toBe(false);
    expect(meals.createMeal).not.toHaveBeenCalled();
  });
});

describe("correcting one of several things (§9)", () => {
  it("\"not milk, almond milk\" after \"add milk and bananas\" swaps the milk and leaves the bananas alone", async () => {
    const done = await executeIntent(
      intent({
        parameters: {
          items: ["almond milk", "Bananas"],
          corrects: { actionId: "a-1", actionType: "add_to_list", result: { items: [{ name: "Milk", consumableId: "c-milk", alreadyTracked: false }, { name: "Bananas", consumableId: "c-ban", alreadyTracked: false }] } },
        },
      }),
      context(),
    );
    expect(commerce.retireConsumable).toHaveBeenCalledTimes(1);
    expect(commerce.retireConsumable).toHaveBeenCalledWith(expect.anything(), { id: "c-milk", householdId: "hh-1" });
    expect(commerce.createConsumable).toHaveBeenCalledTimes(1);
    expect(commerce.createConsumable).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: "Almond milk" }));
    expect(done.ok && done.text).toBe("Took **Milk** back off the [shopping list](/groceries?view=to-buy). Added **Almond milk** (1 pc) to the [shopping list](/groceries?view=to-buy).\n💡 Not the amount you wanted? Say \"make it 2 litres\" or \"make it 6\".");
  });
});

describe("a reminder's wording", () => {
  it("a named day reads \"on Fri 25 Sep\"", async () => {
    const admin = fakeAdmin();
    const done = await executeIntent(intent({ action: "set_reminder", target: { kind: "outcome", reference: "reminders" }, parameters: { what: "buy jam", when: "friday" } }), context({ admin: admin.client }));
    expect(done.ok && done.text).toMatch(/^I will remind you on Fri 25 Sep at 9am/);
    // The time it will actually go off is named too, so the note never disagrees with the reply.
    expect(admin.writes[0]!.row.body).toBe("You asked HomeTalk to remind you on Fri 25 Sep at 9am.");
  });
});

describe("the §21 domain actions — each through its own domain service", () => {
  it("\"remove the bananas\" takes it off the list and never stops tracking it; one not on the list is said so", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-ban", "Bananas", { toBuy: { quantity: 6, unit: "pcs" } })]);
    const done = await executeIntent(intent({ action: "remove_from_list", parameters: { items: ["bananas", "caviar"] } }), context());
    expect(inventory.adjustListEntry).toHaveBeenCalledTimes(1);
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-ban", kind: "remove" }));
    expect(commerce.retireConsumable).not.toHaveBeenCalled();
    expect(done.ok && done.text).toMatch(/^Took \*\*Bananas\*\* off the .* \*\*Caviar\*\* was not on the/);
  });

  it("\"remove 500 grams of rice\" takes that much off the list, never what is at home (Groceries G)", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-rice", "Rice", { unit: "kg", toBuy: { quantity: 2000, unit: "g" }, stock: { quantity: 3000, unit: "g" } })]);
    inventory.adjustListEntry.mockResolvedValueOnce({ before: 2000, after: 1500, unit: "g", version: 2, clamped: false, replayed: false, conflict: false, entryId: "e-c-rice" });
    const done = await executeIntent(intent({ action: "remove_from_list", parameters: { item: "500 grams of rice" } }), context());
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-rice", kind: "subtract", amount: { quantity: 500, unit: "g" } }));
    expect(inventory.changeStock).not.toHaveBeenCalled();
    expect(done.ok && done.text).toMatch(/^Took \*\*500 g\*\* of \*\*Rice\*\* off \(now \*\*1\.5 kg\*\* to buy\)/);
  });

  it("removing something that was never there changes nothing, and says so (§12)", async () => {
    const done = await executeIntent(intent({ action: "remove_from_list", parameters: { item: "caviar" } }), context());
    expect(inventory.adjustListEntry).not.toHaveBeenCalled();
    expect(done.ok && unchangedResult(done.result)).toBe(true);
  });

  it("\"mark Asmi's worksheet complete\" is the School service's own done", async () => {
    const done = await executeIntent(intent({ action: "complete_school_item", target: { kind: "member", reference: "asmi" }, parameters: { schoolItemId: "s-ws", title: "Maths worksheet", childName: "Asmi" } }), context());
    expect(school.completeSchoolItem).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "s-ws", byMemberId: context().actorMemberId }));
    expect(done.ok && done.text).toMatch(/^Marked Asmi's \*\*Maths worksheet\*\* done/);
  });

  it("a child saying their own work is done is told it waits for a grown-up, never that it is done", async () => {
    school.completeSchoolItem.mockResolvedValueOnce("waiting");
    const said = await executeIntent(intent({ action: "complete_school_item", target: { kind: "member", reference: "asmi" }, parameters: { schoolItemId: "s-ws", title: "Maths worksheet", childName: "Asmi" } }), context());
    expect(said.ok && said.text).toBe("Sent **Maths worksheet** to a grown-up to check. Your star comes when they say yes.");
  });

  it("\"move Manan's science project to Friday\" keeps the time of day it was due", async () => {
    await executeIntent(
      intent({ action: "adjust_schedule", target: { kind: "event" }, parameters: { schoolItemId: "s-sci", title: "Science project", childName: "Manan", dueAt: "2026-09-29T11:30:00.000Z", toResolved: { date: "2026-09-25", label: "Fri 25 Sep", precision: "day" } } }),
      context(),
    );
    // 17:00 in Kolkata, on the new day.
    expect(school.updateSchoolItem).toHaveBeenCalledWith(expect.anything(), "hh-1", "s-sci", { dueAt: "2026-09-25T11:30:00.000Z", dueTimeKnown: true, endsAt: null });
  });

  it("an all-day item moved to another day stays all-day — it is never given a time nobody said (14-014)", async () => {
    await executeIntent(
      intent({ action: "adjust_schedule", target: { kind: "event" }, parameters: { schoolItemId: "s-sci", title: "Science project", childName: "Manan", dueAt: "2026-09-29T00:00:00.000Z", dueTimeKnown: false, endsAt: null, toResolved: { date: "2026-09-25", label: "Fri 25 Sep", precision: "day" } } }),
      context(),
    );
    expect(school.updateSchoolItem).toHaveBeenCalledWith(expect.anything(), "hh-1", "s-sci", { dueAt: "2026-09-25T00:00:00.000Z", dueTimeKnown: false, endsAt: null });
  });

  it("a timed event moved to another day keeps its start and its length", async () => {
    await executeIntent(
      intent({ action: "adjust_schedule", target: { kind: "event" }, parameters: { schoolItemId: "s-sci", title: "PTM", childName: "Manan", dueAt: "2026-09-29T03:30:00.000Z", dueTimeKnown: true, endsAt: "2026-09-29T05:30:00.000Z", toResolved: { date: "2026-09-25", label: "Fri 25 Sep", precision: "day" } } }),
      context(),
    );
    expect(school.updateSchoolItem).toHaveBeenCalledWith(expect.anything(), "hh-1", "s-sci", { dueAt: "2026-09-25T03:30:00.000Z", dueTimeKnown: true, endsAt: "2026-09-25T05:30:00.000Z" });
  });

  it("a repair is logged against the household's own appliance, and nobody is contacted", async () => {
    home.createServiceRequest.mockResolvedValue({ id: "sr-1" });
    const done = await executeIntent(intent({ action: "raise_service_request", target: { kind: "outcome", reference: "home" }, parameters: { assetId: "a-wm", assetName: "Washing machine", symptom: "is making that noise" } }), context());
    expect(home.createServiceRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ assetId: "a-wm", subject: "Washing machine is making that noise", nextActionBy: "household" }));
    expect(done.ok && done.text).toMatch(/Nobody has been contacted/);
  });

  it("protected family time is a real, owned block on the calendar", async () => {
    family.createEvent.mockResolvedValue({ id: "ev-1" });
    const done = await executeIntent(
      intent({ action: "plan_event", target: { kind: "event" }, parameters: { what: "family time", protected: true, windowResolved: { date: "2026-09-26", label: "Saturday evening (Sat 26 Sep)", window: { from: "17:00", to: "21:00" }, precision: "part_of_day" } } }),
      context(),
    );
    expect(family.createEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: "Family time", kind: "family_time", protected: true, ownerMemberId: "m-priya", startsAt: "2026-09-26T11:30:00.000Z", endsAt: "2026-09-26T15:30:00.000Z" }));
    expect(done.ok && done.text).toMatch(/^Saturday evening, 5pm–9pm, is now kept free for \*\*family time\*\* on the family calendar/);
  });

  it("a plan with only a start holds an hour from it, and the reply names the start alone", async () => {
    family.createEvent.mockResolvedValue({ id: "ev-2" });
    const done = await executeIntent(intent({ action: "plan_event", target: { kind: "event" }, parameters: { what: "dinner", windowResolved: { date: "2026-09-26", endDate: "2026-09-26", label: "Sat 26 Sep at 8pm", window: { from: "20:00", to: "20:00" }, precision: "part_of_day" } } }), context());
    expect(family.createEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ startsAt: "2026-09-26T14:30:00.000Z", endsAt: "2026-09-26T15:30:00.000Z" }));
    expect(done.ok && done.text).toMatch(/^Put \*\*dinner\*\* on the family calendar on Sat 26 Sep, from 8pm\./);
  });

  it("a trip over a weekend goes on the calendar as both whole days", async () => {
    family.createEvent.mockResolvedValue({ id: "ev-3" });
    const trip = intent({ action: "plan_event", target: { kind: "event" }, parameters: { what: "Lonavala", wholeSpan: true, windowResolved: { date: "2026-09-26", endDate: "2026-09-27", label: "this weekend (Sat 26 Sep – Sun 27 Sep)", precision: "range", window: null } } });
    expect(canExecute(trip)).toBe(true);
    const done = await executeIntent(trip, context());
    expect(family.createEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ allDay: true, startsAt: "2026-09-25T18:30:00.000Z", endsAt: "2026-09-27T18:29:00.000Z" }));
    expect(done.ok && done.text).toMatch(/^Put \*\*Lonavala\*\* on the family calendar this weekend, all day/);
  });

  it("days away are each noted, and undone together", async () => {
    helpers.recordAvailabilityException.mockReset().mockResolvedValue(undefined);
    const whenResolved = { date: "2026-09-25", endDate: "2026-09-27", precision: "range", window: null, label: "Fri 25 Sep to Sun 27 Sep" };
    const done = await executeIntent(intent({ action: "record_absence", target: { kind: "member", reference: "sunita" }, parameters: { memberId: "m-sunita", when: "friday to sunday", whenResolved } }), context(noLeave()));
    expect(helpers.recordAvailabilityException.mock.calls.map((call) => call[1].onDate)).toEqual(["2026-09-25", "2026-09-26", "2026-09-27"]);
    expect(done.ok && done.result).toMatchObject({ onDate: "2026-09-25", onDates: ["2026-09-25", "2026-09-26", "2026-09-27"] });
    helpers.removeAvailabilityException.mockClear();
    await executeIntent(intent({ action: "record_absence", target: { kind: "member", reference: "sunita" }, parameters: { memberId: "m-sunita", when: "tomorrow", corrects: { actionId: "a-3", actionType: "record_absence", result: done.ok ? done.result : {} } } }), context(noLeave()));
    expect(helpers.removeAvailabilityException.mock.calls.map((call) => call[1].onDate)).toEqual(["2026-09-25", "2026-09-26", "2026-09-27"]);
  });

  it("\"sometime this weekend\" is not a time, so nothing goes on the calendar", () => {
    expect(canExecute(intent({ action: "plan_event", target: { kind: "event" }, parameters: { what: "a picnic", windowResolved: { date: "2026-09-26", endDate: "2026-09-27", precision: "range", window: null } } }))).toBe(false);
  });
});

describe("HomeTalk and HomeSend share one truth about the list (§15)", () => {
  it("what HomeTalk added is what HomeSend reconciliation sees as already on record", async () => {
    // HomeTalk adds milk…
    const added = await executeIntent(intent({ parameters: { item: "milk" } }), context());
    expect(added.ok).toBe(true);
    // …and the same consumables table is what a forwarded "buy milk" is checked against.
    commerce.listConsumables.mockResolvedValue([consumable("c-1", "Milk")]);
    const reconciled = await reconcileHomeSend({} as SupabaseClient, "hh-1", { kind: "grocery_item", title: "Milk" }, { timezone: "Asia/Kolkata", now: NOW });
    expect(reconciled?.proposal.type).toBe("duplicate");
  });

  it("and what HomeSend put on the list is what HomeTalk will not add twice", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-2", "Amul milk", { unit: "l", toBuy: { quantity: 1000, unit: "ml" } })]);
    const done = await executeIntent(intent({ parameters: { item: "milk" } }), context());
    expect(commerce.createConsumable).not.toHaveBeenCalled();
    expect(done.ok && unchangedResult(done.result)).toBe(true);
  });
});

describe("what is at home, from conversation (Groceries Phase 2)", () => {
  const stockIntent = (action: "set_stock" | "use_stock" | "mark_bought", items: string[]) =>
    intent({ action, target: { kind: "outcome", reference: "groceries.stocked" }, parameters: { items } });

  it("D: \"we have 10 eggs\" sets what is at home, leaves the list alone, and points at it", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-eggs", "Eggs", { toBuy: { quantity: 6, unit: "pcs" } })]);
    inventory.changeStock.mockResolvedValue({ before: null, after: 10, unit: "pcs", version: 1, clamped: false, replayed: false, conflict: false });
    const done = await executeIntent(stockIntent("set_stock", ["10 eggs in the fridge"]), context());
    expect(inventory.changeStock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-eggs", kind: "set", amount: { quantity: 10, unit: "pcs" }, source: "stated" }));
    expect(inventory.adjustListEntry).not.toHaveBeenCalled();
    expect(done.ok && done.text).toMatch(/^\*\*Eggs\*\*: \*\*10 pcs\*\* at home now\. It is also on the \[shopping list\].*\(\*\*6 pcs\*\*\)/);
  });

  it("\"used 20 eggs\" with 10 at home stops at none, and says so", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-eggs", "Eggs", { stock: { quantity: 10, unit: "pcs" } })]);
    inventory.changeStock.mockResolvedValue({ before: 10, after: 0, unit: "pcs", version: 2, clamped: true, replayed: false, conflict: false });
    const done = await executeIntent(stockIntent("use_stock", ["20 eggs"]), context());
    expect(done.ok && done.text).toBe("That was more **Eggs** than was recorded, so there is none at home now.");
  });

  it("a count needs a number: \"we have eggs\" is not carried out", () => {
    expect(canExecute(stockIntent("set_stock", ["eggs"]))).toBe(false);
    expect(canExecute(stockIntent("set_stock", ["10 eggs"]))).toBe(true);
  });

  it("E: \"bought 2 kg potatoes and 1 litre milk\" records each once and leaves any rest on the list", async () => {
    inventory.listGroceries.mockResolvedValue([
      grocery("c-pot", "Potatoes", { unit: "kg", toBuy: { quantity: 2000, unit: "g" } }),
      grocery("c-milk", "Milk", { unit: "l", toBuy: { quantity: 2000, unit: "ml" } }),
    ]);
    inventory.markBought
      .mockResolvedValueOnce({ remaining: 0, unit: "g", stockAfter: 2000, replayed: false })
      .mockResolvedValueOnce({ remaining: 1000, unit: "ml", stockAfter: 1000, replayed: false });
    const done = await executeIntent(stockIntent("mark_bought", ["2 kg potatoes", "1 litre milk"]), context());
    expect(inventory.markBought).toHaveBeenCalledTimes(2);
    expect(inventory.markBought).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({ entryId: "e-c-pot", amount: { quantity: 2000, unit: "g" }, purchasedOn: "2026-09-23" }));
    expect(done.ok && done.text).toBe(
      "Recorded **2 kg** of **Potatoes** bought (now **2 kg** at home). Recorded **1 L** of **Milk** bought (now **1 L** at home). **1 L** is still on the [shopping list](/groceries?view=to-buy).",
    );
  });

  it("something bought that was not on the list is recorded the same way, once", async () => {
    inventory.listGroceries.mockResolvedValue([grocery("c-bread", "Bread")]);
    inventory.markBought.mockResolvedValue({ remaining: 0, unit: "pcs", stockAfter: 1, replayed: false });
    await executeIntent(stockIntent("mark_bought", ["bread"]), context());
    expect(inventory.adjustListEntry).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ itemId: "c-bread", kind: "add", amount: { quantity: 1, unit: "pcs" } }));
    expect(inventory.markBought).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entryId: "e-new", amount: { quantity: 1, unit: "pcs" } }));
  });
});
