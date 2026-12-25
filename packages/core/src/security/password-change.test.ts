import { describe, expect, it } from "vitest";

import { LINK_PROOF_MS, openedByFreshLink, signsInWithPassword } from "./password-change";

const now = Date.UTC(2026, 11, 25, 14, 0, 0);
const at = (msAgo: number) => (now - msAgo) / 1000;

describe("openedByFreshLink", () => {
  it.each(["otp", "recovery", "invite", "magiclink"])("accepts a session a fresh %s link opened", (method) => {
    expect(openedByFreshLink([{ method, timestamp: at(60_000) }], now)).toBe(true);
  });

  it.each(["password", "oauth", "token_refresh"])("refuses a session opened by %s, however fresh", (method) => {
    expect(openedByFreshLink([{ method, timestamp: at(0) }], now)).toBe(false);
  });

  it("refuses a link used too long ago, even beside a fresh password sign-in", () => {
    expect(openedByFreshLink([{ method: "otp", timestamp: at(LINK_PROOF_MS) }, { method: "password", timestamp: at(0) }], now)).toBe(false);
  });

  it.each([undefined, null, "otp", {}, [null], ["otp"], [{ method: "otp" }], [{ method: "otp", timestamp: "now" }]])("refuses %j", (amr) => {
    expect(openedByFreshLink(amr, now)).toBe(false);
  });
});

describe("signsInWithPassword", () => {
  it("is true only with an email sign-in", () => {
    expect(signsInWithPassword(["google", "email"])).toBe(true);
    expect(signsInWithPassword(["google"])).toBe(false);
    expect(signsInWithPassword(["phone"])).toBe(false);
    expect(signsInWithPassword(undefined)).toBe(false);
  });
});
