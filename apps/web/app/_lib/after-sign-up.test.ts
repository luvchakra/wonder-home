import { describe, expect, it } from "vitest";

import { keepNext } from "@wonderhome/core/security/same-site-path";

import { afterSignUp } from "./after-sign-up";

describe("an invitation through sign-up (HOME-29)", () => {
  it("is carried from Sign in to Create account and back", () => {
    expect(keepNext("/sign-up", "/invite/abc")).toBe("/sign-up?next=%2Finvite%2Fabc");
    expect(keepNext("/sign-up", undefined)).toBe("/sign-up");
    expect(keepNext("/sign-up", "https://evil.example")).toBe("/sign-up");
  });

  it("is where a new account goes; everyone else sets up a household", () => {
    expect(afterSignUp("/invite/abc")).toBe("/invite/abc");
    for (const other of [null, "/", "//evil.example", "https://evil.example"]) expect(afterSignUp(other)).toBe("/welcome");
  });
});
