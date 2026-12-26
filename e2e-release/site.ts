import { test as base } from "@playwright/test";

import { TEST_HOST, testSiteHeaders } from "../scripts/release-way-in.mjs";

/** Playwright's `test`, let through Vercel's sign-in on the test site (scripts/release-way-in.mjs says how). */
export const test = base.extend<{ letIn: void }>({
  // A redirect is answered to the test, not followed, so the header can't travel to another site.
  request: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, extraHTTPHeaders: await testSiteHeaders(baseURL), maxRedirects: 0 });
    await use(context);
    await context.dispose();
  },
  letIn: [
    async ({ context }, use) => {
      await context.route(
        (url) => url.hostname === TEST_HOST,
        async (route) => route.continue({ headers: { ...(await route.request().allHeaders()), ...(await testSiteHeaders(route.request().url())) } }),
      );
      await use();
    },
    { auto: true },
  ],
});
