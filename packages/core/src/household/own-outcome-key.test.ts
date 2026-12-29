import { describe, expect, it } from "vitest";

import { ownOutcomeKey, ownSlugs, withOwnKeys } from "./own-outcome-key";

describe("one child's or one pet's own responsibility (02-012)", () => {
  it("finds the entry setup wrote", () => {
    const slug = ownSlugs([{ id: "c1", name: "Avni Sengupta" }]).get("c1");
    expect(withOwnKeys(["school.homework_done", "kids.school_bag"], slug)).toEqual([
      ownOutcomeKey("school.homework_done", "Avni Sengupta"),
      "school.homework_done",
      "kids.school_bag.avni_sengupta",
      "kids.school_bag",
    ]);
  });

  it("still finds it after a rename, by the name it was made with (02-013)", () => {
    expect(ownSlugs([{ id: "c1", name: "Avnita", setupName: "Avni" }]).get("c1")).toBe("avni");
  });

  it("never guesses between two who share a slug", () => {
    expect([...ownSlugs([{ id: "a", name: "मोती" }, { id: "b", name: "शेरू" }, { id: "c", name: "Rusty" }])]).toEqual([["c", "rusty"]]);
    expect(withOwnKeys(["pets.fed"], undefined)).toEqual(["pets.fed"]);
  });
});
