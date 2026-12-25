import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isAdmin: true,
  setAutonomyForOutcomes: vi.fn<(supabase: unknown, input: Record<string, unknown>) => Promise<number>>(async () => 2),
  savePolicy: vi.fn<(supabase: unknown, input: Record<string, unknown>) => Promise<{ downstream: string[] }>>(async () => ({ downstream: [] })),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@wonderhome/core/db/server", () => ({ createClient: async () => ({}) }));
vi.mock("@wonderhome/core/identity/households", () => ({
  listMembers: async () => [],
  requireHouseholdAdmin: async () => {
    if (!state.isAdmin) {
      const { ApiError } = await import("@wonderhome/core/api/errors");
      throw ApiError.forbidden("Only an administrator can change this.");
    }
    return { memberId: "44444444-4444-4444-8444-444444444444", household: { ownerMemberId: null }, locale: { household: { currency: "INR" } } };
  },
}));
vi.mock("@wonderhome/core/household/configuration-repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wonderhome/core/household/configuration-repository")>()),
  setAutonomyForOutcomes: state.setAutonomyForOutcomes,
  savePolicy: state.savePolicy,
}));

const { savePolicyAction, setGroupAutonomyAction } = await import("./configuration-actions");

const HOUSEHOLD = "33333333-3333-4333-8333-333333333333";

function choice(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries({ householdId: HOUSEHOLD, outcomeKeys: "laundry.ready,home.cleaning", aiMode: "prepare", ...fields })) form.set(name, value);
  return form;
}

describe("setGroupAutonomyAction", () => {
  beforeEach(() => {
    state.isAdmin = true;
    state.setAutonomyForOutcomes.mockClear();
  });

  it("sets the chosen mode on every outcome in the group and reports how many changed", async () => {
    const result = await setGroupAutonomyAction({}, choice({}));

    expect(state.setAutonomyForOutcomes).toHaveBeenCalledTimes(1);
    expect(state.setAutonomyForOutcomes.mock.calls[0]![1]).toMatchObject({
      householdId: HOUSEHOLD,
      outcomeKeys: ["laundry.ready", "home.cleaning"],
      aiMode: "prepare",
    });
    expect(result).toEqual({ notice: "Updated 2 responsibilities." });
  });

  it.each(["always", "observe", "approve"])("refuses %s, which is not one of the two choices, and changes nothing", async (aiMode) => {
    const result = await setGroupAutonomyAction({}, choice({ aiMode }));

    expect(state.setAutonomyForOutcomes).not.toHaveBeenCalled();
    expect(result.error).toBeTruthy();
  });

  it("refuses a malformed outcome key, and changes nothing", async () => {
    const result = await setGroupAutonomyAction({}, choice({ outcomeKeys: "Laundry Ready" }));

    expect(state.setAutonomyForOutcomes).not.toHaveBeenCalled();
    expect(result.error).toBe("That is not a valid outcome key.");
  });

  it("refuses when the person is not an administrator, and changes nothing", async () => {
    state.isAdmin = false;
    const result = await setGroupAutonomyAction({}, choice({}));

    expect(state.setAutonomyForOutcomes).not.toHaveBeenCalled();
    expect(result.error).toBe("Only an administrator can change this.");
  });
});

describe("savePolicyAction", () => {
  const limit = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ householdId: HOUSEHOLD, name: "Groceries", limit: "2000.50", conditionStartHour: "", conditionEndHour: "", ...fields })) form.set(name, value);
    return form;
  };
  beforeEach(() => {
    state.isAdmin = true;
    state.savePolicy.mockClear();
  });

  it("saves a decimal amount in the household's currency, with empty hours as no hours", async () => {
    await savePolicyAction({}, limit({}));
    expect(state.savePolicy.mock.calls[0]![1]).toMatchObject({ category: "spending", name: "Groceries", rule: { limitMinor: 200050, currency: "INR" }, condition: null });
  });

  it("can never reach one of WonderHome's own settings, whatever category is sent (editing \"AI data use\" switched all sharing on)", async () => {
    await savePolicyAction({}, limit({ category: "privacy", name: "AI data use" }));
    expect(state.savePolicy.mock.calls[0]![1]).toMatchObject({ category: "spending" });
  });

  it.each([{ limit: "" }, { limit: "lots" }, { conditionStartHour: "18" }] as Record<string, string>[])("refuses %j and saves nothing", async (fields) => {
    expect((await savePolicyAction({}, limit(fields))).error).toBeTruthy();
    expect(state.savePolicy).not.toHaveBeenCalled();
  });
});
