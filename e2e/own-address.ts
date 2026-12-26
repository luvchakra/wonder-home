import { createHash } from "node:crypto";

import { test as base } from "@playwright/test";

/**
 * Playwright's `test`, with an internet address of its own for each test, as
 * the different people the tests stand for would have. Every spec takes
 * `test` from here (scripts/ci-and-e2e.test.mjs checks).
 *
 * The app allows 30 sign-in attempts per address in 10 minutes
 * (`auth.attempt`). On the runner every test comes from 127.0.0.1, so the
 * suite shared one allowance, and on 26 December 2026 new specs that sign in
 * for every test used it up: the rest of the night's sign-ins were refused.
 * The limit stays on. A test that tries too often still meets it, alone.
 *
 * On the live site Vercel sets this header itself, so nobody can pick theirs.
 */
export const test = base.extend({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, info) => {
    await use({ ...extraHTTPHeaders, "x-forwarded-for": addressOf(`${info.testId}:${info.retry}:${info.repeatEachIndex}`) });
  },
});

/** An address in 10.0.0.0/8, which nobody on the internet has. */
function addressOf(name: string): string {
  const [a, b, c] = createHash("sha256").update(name).digest();
  return `10.${a}.${b}.${c}`;
}
