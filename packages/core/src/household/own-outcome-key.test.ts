import { describe, expect, it } from "vitest";

import { ownOutcomeKey, ownSlugs, withOwnKeys } from "./own-outcome-key";

describe("one child's or one pet's own responsibility (02-012)", () => {
  it("finds the entry setup wrote", () => {
    const slug = ownSlugs([{ id: "c1", name: "Asmi Chakraborty" }]).get("c1");
    expect(withOwnKeys(["school.homework_done", "kids.school_bag"], slug)).toEqual([
      ownOutcomeKey("school.homework_done", "Asmi Chakraborty"),
      "school.homework_done",
      "kids.school_bag.asmi_chakraborty",
      "kids.school_bag",
    ]);
  });

  it("still finds it after a rename, by the name it was made with (02-013)", () => {
    expect(ownSlugs([{ id: "c1", name: "Asmita", setupName: "Asmi" }]).get("c1")).toBe("asmi");
  });

  it("never guesses between two who share a slug", () => {
    expect([...ownSlugs([{ id: "a", name: "मोती" }, { id: "b", name: "शेरू" }, { id: "c", name: "Rowdy" }])]).toEqual([["c", "rowdy"]]);
    expect(withOwnKeys(["pets.fed"], undefined)).toEqual(["pets.fed"]);
  });
});
