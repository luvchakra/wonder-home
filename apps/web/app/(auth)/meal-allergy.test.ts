import { beforeEach, describe, expect, it, vi } from "vitest";

/** A meal planned by hand was never checked against anyone's allergies (2026-12-24). */
const state = vi.hoisted(() => ({ createMeal: vi.fn(async () => ({ id: "meal-1" })), updateMeal: vi.fn(async () => undefined), addMealIngredients: vi.fn(async () => undefined), saveCatalogRecipe: vi.fn(async () => ({ recipeId: "66666666-6666-4666-8666-666666666666", name: "Pulao", created: true })), ingredients: ["Rice", "Cashew nuts"] }));

vi.mock("server-only", () => ({}));
vi.mock("@wonderhome/core/config/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wonderhome/core/config/env")>()),
  publicEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "http://localhost" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@wonderhome/core/db/server", () => ({ createClient: async () => ({}) }));
vi.mock("@wonderhome/core/identity/households", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wonderhome/core/identity/households")>()),
  requireMembership: async () => ({ memberId: "44444444-4444-4444-8444-444444444444", household: { timezone: "Asia/Kolkata" } }),
}));
vi.mock("@wonderhome/core/meals/allergy-repository", () => ({
  listAllergyRules: async () => [{ name: "Meera", food: "nuts" }],
  recipeIngredientNames: async () => state.ingredients,
}));
vi.mock("@wonderhome/core/meals/recipe-catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wonderhome/core/meals/recipe-catalog")>()),
  getCatalogRecipe: async () => ({ id: "c-1", name: "Pulao", ingredients: state.ingredients.map((name) => ({ name })) }),
}));
vi.mock("@wonderhome/core/meals/catalog-copy", () => ({ saveCatalogRecipe: state.saveCatalogRecipe, householdCopyOf: async () => null }));
vi.mock("@wonderhome/core/meals/ingredient-links", () => ({ linkIngredients: async () => ({ lines: [], entries: [] }) }));
vi.mock("@wonderhome/core/meals/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wonderhome/core/meals/repository")>()),
  createMeal: state.createMeal,
  updateMeal: state.updateMeal,
  addMealIngredients: state.addMealIngredients,
  attachIngredients: async () => undefined,
  setMealEssentials: async () => undefined,
}));

const { addMealIngredientsAction, addSuggestedMealAction, createMealAction, updateMealAction } = await import("./meal-actions");
const { planCatalogRecipeAction } = await import("./recipe-actions");
const { applyDishIdeaAction } = await import("./dish-idea-actions");

const meal = (fields: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    householdId: "33333333-3333-4333-8333-333333333333",
    mealId: "55555555-5555-4555-8555-555555555555",
    recipeId: "66666666-6666-4666-8666-666666666666",
    name: "Pulao",
    slot: "dinner",
    onDate: "2026-12-25",
    readyByTime: "20:00",
    ...fields,
  }))
    form.set(name, value);
  return form;
};

describe("a meal planned by hand", () => {
  beforeEach(() => {
    state.createMeal.mockClear();
    state.updateMeal.mockClear();
    state.ingredients = ["Rice", "Cashew nuts"];
  });

  it("is not planned until someone says yes to the allergy, and then it is", async () => {
    const stopped = await createMealAction({}, meal());
    expect(stopped.allergy?.hits).toEqual([expect.objectContaining({ name: "Meera", food: "nuts", ingredient: "Cashew nuts" })]);
    expect(state.createMeal).not.toHaveBeenCalled();
    const planned = await createMealAction({}, meal({ allergyOk: stopped.allergy!.key }));
    expect(planned).toEqual({ notice: expect.any(String) });
    expect(state.createMeal).toHaveBeenCalledTimes(1);
  });

  it("does not take a yes meant for another dish", async () => {
    expect((await createMealAction({}, meal({ allergyOk: "yes" }))).allergy).toBeTruthy();
    expect(state.createMeal).not.toHaveBeenCalled();
  });

  it("asks when a planned meal is changed to it", async () => {
    expect((await updateMealAction({}, meal())).allergy).toBeTruthy();
    expect(state.updateMeal).not.toHaveBeenCalled();
  });

  it("plans a safe dish without a word", async () => {
    state.ingredients = ["Rice", "Peas"];
    expect((await createMealAction({}, meal())).allergy).toBeUndefined();
    expect(state.createMeal).toHaveBeenCalledTimes(1);
  });
});

describe("every other way to plan a dish (HOME-20)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.ingredients = ["Rice", "Cashew nuts"];
  });

  it("a WonderHome recipe's own page asks before anything is saved, and plans on the yes", async () => {
    const stopped = await planCatalogRecipeAction({}, meal({ slug: "pulao" }));
    expect(stopped.allergy?.hits).toHaveLength(1);
    expect(state.saveCatalogRecipe).not.toHaveBeenCalled();
    expect(await planCatalogRecipeAction({}, meal({ slug: "pulao", allergyOk: stopped.allergy!.key }))).toEqual({ notice: expect.any(String) });
    expect(state.createMeal).toHaveBeenCalledTimes(1);
  });

  it("ingredients written on a meal already planned are asked about too", async () => {
    const written = { householdId: "33333333-3333-4333-8333-333333333333", mealId: "55555555-5555-4555-8555-555555555555", rows: { names: ["Cashews"], quantities: ["100"], units: ["g"] } };
    const stopped = await addMealIngredientsAction(written);
    expect(stopped.allergy?.hits).toEqual([expect.objectContaining({ name: "Meera", ingredient: "Cashews" })]);
    expect(state.addMealIngredients).not.toHaveBeenCalled();
    expect(await addMealIngredientsAction({ ...written, allergyOk: stopped.allergy!.key })).toEqual({ notice: "Saved." });
  });

  it("a suggestion and an idea are checked again when they are planned", async () => {
    expect((await addSuggestedMealAction({}, meal())).allergy).toBeTruthy();
    const idea = JSON.stringify({ name: "Kaju curry", cuisine: null, totalMinutes: 30, serves: 4, method: null, ingredients: [{ name: "Onion", quantity: 1, unit: "unit", consumableId: null }] });
    expect((await applyDishIdeaAction({}, meal({ idea, use: "plan" }))).allergy).toBeTruthy();
    expect(state.createMeal).not.toHaveBeenCalled();
  });
});
