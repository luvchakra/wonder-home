import { describe, expect, it } from "vitest";

import { allergenIn, allergyHits, allergyKey } from "./allergy";
import { checkPreferences } from "./meals";

describe("finding an allergen in a dish", () => {
  it.each([
    ["eggs", "Egg"],
    ["Peanuts", "Roasted peanut"],
    ["peanut", "Groundnut oil"],
    ["nuts", "Cashews"],
    ["dairy", "Paneer"],
    ["milk", "Fresh cream"],
    ["gluten", "Atta"],
    ["shellfish", "Prawns"],
    ["mushrooms", "Button mushroom"],
    ["strawberries", "Strawberry"],
    ["tomatoes", "Tomato"],
    ["nuts and dairy", "Ghee"],
  ])("%s finds %s", (subject, ingredient) => {
    expect(allergenIn(subject, ["Salt", ingredient])).toBe(ingredient);
  });

  it.each([
    ["eggs", "Eggplant"],
    ["nuts", "Nutmeg"],
    ["nuts", "Coconut"],
    ["dairy", "Coconut milk"],
    ["gluten", "Rice flour"],
    ["fish", "Paneer"],
  ])("%s does not find %s", (subject, ingredient) => {
    expect(allergenIn(subject, [ingredient])).toBeNull();
  });

  it("keeps the nut in a plant milk", () => {
    expect(allergenIn("nuts", ["Almond milk"])).toBe("Almond milk");
  });

  it("reads the dish's own name when no ingredients are written", () => {
    const hits = allergyHits({ name: "Peanut chikki", ingredients: [] }, [{ name: "Asmi", food: "peanuts" }, { name: null, food: "egg" }]);
    expect(hits).toEqual([{ name: "Asmi", food: "peanuts", ingredient: "Peanut chikki" }]);
    expect(allergyKey(hits)).not.toBe(allergyKey([]));
  });

  it("rules the dish out wherever WonderHome picks one, singular or plural", () => {
    const verdict = checkPreferences([{ name: "Egg" }], [{ memberId: "m", kind: "allergy", subject: "eggs", source: "stated" } as never], ["m"]);
    expect(verdict).toMatchObject({ allowed: false, severity: "unsafe" });
  });
});
