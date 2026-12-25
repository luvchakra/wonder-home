import { describe, expect, it } from "vitest";

import { judgeFrom } from "../judge";
import { judgeSenderDomain } from "./sender-judge";

const names = { schoolNames: ["Greenfield Public School"], payeeNames: ["Tata Power"] };
const answering = (pick: string, confidence = 0.95) => judgeFrom("anthropic", async () => ({ pick, confidence, reason: "test" }));

describe("is a sender's domain a school or payee on record (S1)", () => {
  it("returns the basis of the pick", async () => {
    expect(await judgeSenderDomain("office@greenfield.edu.in", names, answering("C1"))).toBe("school");
    expect(await judgeSenderDomain("bills@tatapower.com", names, answering("C2"))).toBe("payee");
  });

  it("none means ask the family", async () => {
    expect(await judgeSenderDomain("pay@tatapower-refund.xyz", names, answering("none"))).toBe("none");
  });

  it("needs 0.9: a 0.85 answer leaves it to the name rule", async () => {
    expect(await judgeSenderDomain("bills@tatapower.com", names, answering("C2", 0.85))).toBeNull();
  });

  it("no model, no address domain, nothing on record or a failing model: the rule decides", async () => {
    expect(await judgeSenderDomain("bills@tatapower.com", names, null)).toBeNull();
    expect(await judgeSenderDomain("not-an-address", names, answering("C1"))).toBeNull();
    expect(await judgeSenderDomain("bills@tatapower.com", { schoolNames: [], payeeNames: [] }, answering("C1"))).toBeNull();
    expect(await judgeSenderDomain("bills@tatapower.com", names, judgeFrom("anthropic", async () => { throw new Error("down"); }))).toBeNull();
  });

  it("a label beyond the list is rejected", async () => {
    expect(await judgeSenderDomain("bills@tatapower.com", names, answering("C3"))).toBeNull();
  });
});
