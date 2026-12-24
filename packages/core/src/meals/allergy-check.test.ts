import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rules: vi.fn(async () => [{ name: "Meera", food: "nuts" }]),
  own: ["Rice", "Peas"] as string[],
  copy: null as { id: string; name: string } | null,
}));
vi.mock("./allergy-repository", () => ({ listAllergyRules: state.rules, recipeIngredientNames: async () => state.own }));
vi.mock("./catalog-copy", () => ({ householdCopyOf: async () => state.copy }));
vi.mock("./recipe-catalog", () => ({ getCatalogRecipe: async () => ({ id: "c-1", name: "Pulao", ingredients: [{ name: "Rice" }, { name: "Cashews", optional: true }] }) }));

const { allergyStop } = await import("./allergy-check");
const { allergyPhrase } = await import("./allergy");

const check = (over: object = {}) => allergyStop({} as never, { householdId: "hh", name: "Pulao", supabaseUrl: "", ok: null, ...over });

describe("the one allergy check", () => {
  beforeEach(() => {
    state.own = ["Rice", "Peas"];
    state.copy = null;
  });

  it("reads a WonderHome dish, a recipe, typed ingredients and the dish's own name", async () => {
    expect((await check({ catalogSlug: "pulao" }))?.hits[0]).toMatchObject({ name: "Meera", ingredient: "Cashews" });
    expect(await check({ recipeId: "r-1" })).toBeNull();
    expect(await check({ typed: ["almonds"] })).not.toBeNull();
    expect(await check({ name: "Peanut chikki" })).not.toBeNull();
  });

  it("goes by the household's own version of a WonderHome dish where it has one", async () => {
    state.copy = { id: "r-1", name: "Pulao" };
    expect(await check({ catalogSlug: "pulao" })).toBeNull();
    state.own = ["Rice", "Walnuts"];
    expect((await check({ catalogSlug: "pulao" }))?.hits[0]).toMatchObject({ ingredient: "Walnuts" });
  });

  it("takes a yes only for exactly what it was about", async () => {
    const stop = await check({ typed: ["almonds"] });
    expect(await check({ typed: ["almonds"], ok: stop!.key })).toBeNull();
    expect(await check({ typed: ["cashews"], ok: stop!.key })).not.toBeNull();
  });

  it("throws rather than call a dish safe when the rules cannot be read", async () => {
    state.rules.mockRejectedValueOnce(new Error("down"));
    await expect(check()).rejects.toThrow();
  });

  it("says who and why, or neither", () => {
    const hits = [{ name: "Meera", food: "nuts", ingredient: "Cashews" }, { name: null, food: "egg", ingredient: "Eggs" }];
    expect(allergyPhrase(hits)).toBe("not safe for Meera (nuts: Cashews) and anyone at home (egg: Eggs)");
    expect(allergyPhrase(hits, true)).not.toMatch(/Meera|nuts|egg/i);
  });
});

/** Every file that puts a dish on the plan or changes what is in one asks first (HOME-20): the next way to plan a meal cannot skip it. */
describe("no way to plan a meal goes round the check", () => {
  const root = join(import.meta.dirname, "../../../..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (name === "node_modules" || name === ".next") return [];
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
    });

  it("holds every caller to it", () => {
    const writers = [...files(join(root, "packages/core/src")), ...files(join(root, "apps/web/app"))]
      .filter((path) => !path.endsWith("meals/repository.ts"))
      .flatMap((path) => {
        // One function at a time: a file that checks in one action must check in the next one too.
        const source = readFileSync(path, "utf8");
        return source.split(/\n(?=(?:export )?(?:async )?function )/).filter((part) => /\b(?:createMeal|updateMeal|addMealIngredients|attachRecipeToMeal)\(/.test(part)).map((part) => ({ path: relative(root, path), name: /function (\w+)/.exec(part)?.[1], part }));
      });
    expect(writers.length).toBeGreaterThanOrEqual(10);
    expect(writers.filter(({ part }) => !/\b(?:allergyStop|allergyHits|ruledOut)\(/.test(part)).map(({ path, name }) => `${path}: ${name}`)).toEqual([]);
  });
});
