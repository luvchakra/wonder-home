import { test as base } from "@playwright/test";

/**
 * Playwright's `test`, let through Vercel's sign-in on the test site. The key
 * is sent once, to the site itself, and answered with a cookie the rest of the
 * test uses. Set as a header on every request, it would also go to every
 * other host a page calls, Supabase among them.
 */
export const test = base.extend<{ letIn: void }>({
  letIn: [
    async ({ context, baseURL }, use) => {
      const key = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
      if (key) {
        const answer = await context.request.get(`${baseURL}/api/version`, {
          headers: { "x-vercel-protection-bypass": key, "x-vercel-set-bypass-cookie": "true" },
          maxRedirects: 0,
          failOnStatusCode: false,
        });
        if (answer.status() >= 400) throw new Error(`The test site answered ${answer.status()} to the test key.`);
      }
      await use();
    },
    { auto: true },
  ],
});
