import { expect } from "@playwright/test";

import { test } from "./site";

/** The test site, and a build about to go live, stay closed to everyone else: the same address, asked without the release workflow's token. */
test("a request without the token still meets Vercel's sign-in", async ({ baseURL }) => {
  const response = await fetch(`${baseURL}/api/version`, { redirect: "manual" });
  expect([302, 401, 403]).toContain(response.status);
  if (response.status === 302) expect(new URL(response.headers.get("location")!).hostname).toBe("vercel.com");
});
