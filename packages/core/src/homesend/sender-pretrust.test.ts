import { describe, expect, it } from "vitest";

import { judgeFrom } from "../homebrain/judge";
import { judgedPreTrustBasis, preTrustBasis, registeredName, type KnownSenders } from "./sender-pretrust";

const KNOWN: KnownSenders = {
  addresses: new Map([
    ["dad.mehta@gmail.com", "contact"],
    ["ms.iyer@gmail.com", "contact"],
    ["billing@acme-power.in", "payee"],
  ]),
  schoolDomains: new Set(["dpsrkp.net"]),
  schoolNames: ["Greenwood High School", "St. Mary's"],
  payeeNames: ["BESCOM", "Airtel Ltd."],
};

describe("decision 4 — who the household's records know (the owner, 2026-11-20)", () => {
  it("an exact address on record: a member's or teacher's email, or a payee who sent a recorded bill — even at a webmail domain", () => {
    expect(preTrustBasis("Dad <Dad.Mehta@gmail.com>", KNOWN)).toBe("contact");
    expect(preTrustBasis("billing@acme-power.in", KNOWN)).toBe("payee");
  });

  it("a child's school: a domain its notices or teachers came from, or a domain registered under the school's name", () => {
    expect(preTrustBasis("principal@dpsrkp.net", KNOWN)).toBe("school");
    expect(preTrustBasis("notices@greenwoodhigh.edu.in", KNOWN)).toBe("school");
    expect(preTrustBasis("office@greenwoodhighschool.org", KNOWN)).toBe("school");
  });

  it("a payee on record by its domain's name", () => {
    expect(preTrustBasis("noreply@bescom.co.in", KNOWN)).toBe("payee");
    expect(preTrustBasis("bills@airtel.in", KNOWN)).toBe("payee");
  });

  it("everyone else is still asked: a stranger at webmail, a lookalike subdomain, a short name, no address", () => {
    expect(preTrustBasis("someone@gmail.com", KNOWN)).toBeNull();
    expect(preTrustBasis("bescom@gmail.com", KNOWN)).toBeNull();
    expect(preTrustBasis("pay@bescom.evil.com", KNOWN)).toBeNull();
    expect(preTrustBasis("hello@stmarys.org", { ...KNOWN, schoolNames: ["St"] })).toBeNull();
    expect(preTrustBasis(null, KNOWN)).toBeNull();
    expect(preTrustBasis("not an address", KNOWN)).toBeNull();
  });

  it("the name a domain was registered under skips public suffixes", () => {
    expect(registeredName("bescom.co.in")).toBe("bescom");
    expect(registeredName("mail.greenwoodhigh.edu.in")).toBe("greenwoodhigh");
    expect(registeredName("bescom.evil.com")).toBe("evil");
    expect(registeredName("localhost")).toBeNull();
  });
});

describe("the household's model judges a sender's domain first (plan \"AI for every decision\", S1)", () => {
  const answering = (pick: string, confidence = 0.95) => async () => judgeFrom("anthropic", async () => ({ pick, confidence, reason: "" }));
  const silent = async () => judgeFrom("anthropic", async () => null);
  const never = async () =>
    judgeFrom("anthropic", async () => {
      throw new Error("must not be asked");
    });

  it("an exact address, a webmail domain and a school's own mail domain stay rules: the model is not asked", async () => {
    expect(await judgedPreTrustBasis("billing@acme-power.in", KNOWN, never)).toBe("payee");
    expect(await judgedPreTrustBasis("someone@gmail.com", KNOWN, never)).toBeNull();
    expect(await judgedPreTrustBasis("principal@dpsrkp.net", KNOWN, never)).toBe("school");
  });

  it("a domain the name rule can't place is trusted only on a sure pick of a school or payee on record", async () => {
    expect(await judgedPreTrustBasis("office@gwhs.edu.in", KNOWN, answering("C1"))).toBe("school");
    expect(await judgedPreTrustBasis("alerts@bangaloreelectricity.in", KNOWN, answering("C3"))).toBe("payee");
    expect(await judgedPreTrustBasis("office@gwhs.edu.in", KNOWN, answering("C1", 0.85))).toBeNull();
    expect(await judgedPreTrustBasis("office@gwhs.edu.in", KNOWN, answering("C9"))).toBeNull();
  });

  it("the model's none asks the family, even where the name rule would have trusted; no model leaves it to the rule", async () => {
    expect(await judgedPreTrustBasis("pay@bescom.co.in", KNOWN, answering("none"))).toBeNull();
    expect(await judgedPreTrustBasis("noreply@bescom.co.in", KNOWN, silent)).toBe("payee");
    expect(await judgedPreTrustBasis("noreply@bescom.co.in", KNOWN, async () => null)).toBe("payee");
  });
});
