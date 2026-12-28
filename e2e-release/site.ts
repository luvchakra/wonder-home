import { test as base, type Route } from "@playwright/test";

import { BEHIND_SIGN_IN, wayIn } from "../scripts/release-way-in.mjs";

/**
 * Sends a page's request with the token, once, and never lets the browser carry
 * the token itself: a browser repeats an added header after a redirect, even to
 * another site. A page that redirects within the site is answered with a small
 * page (status 409, so it can't pass for the real one) that opens the new
 * address as a request of its own. Any other redirect goes back without the token.
 */
export async function sendWithToken(route: Route, headersFor: (address: string) => Promise<Record<string, string>>): Promise<void> {
  const request = route.request();
  const headers = { ...(await request.allHeaders()), ...(await headersFor(request.url())) };
  const response = await route.fetch({ headers, maxRedirects: 0 });
  const location = response.status() >= 300 && response.status() < 400 ? response.headers().location : undefined;
  const to = location ? new URL(location, request.url()) : null;
  if (to && request.isNavigationRequest() && to.origin === new URL(request.url()).origin) {
    const address = JSON.stringify(to.href).replaceAll("<", "\\u003c");
    return route.fulfill({ status: 409, contentType: "text/html", body: `<script>location.replace(${address})</script>` });
  }
  return route.fulfill({ response });
}

/** Playwright's `test`, let through Vercel's sign-in (scripts/release-way-in.mjs says how). */
export const test = base.extend<{ letIn: void }>({
  // A redirect is answered to the test, not followed, so the header can't travel to another site.
  request: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, extraHTTPHeaders: await wayIn(baseURL), maxRedirects: 0 });
    await use(context);
    await context.dispose();
  },
  letIn: [
    async ({ context, baseURL }, use) => {
      // Pictures, video and fonts only use up the live site's free hosting (docs/vercel-usage.md).
      if (!BEHIND_SIGN_IN.test(new URL(baseURL ?? "").hostname))
        await context.route("**/*", (route) => (["image", "media", "font"].includes(route.request().resourceType()) ? route.abort() : route.continue()));
      await context.route(
        (url) => BEHIND_SIGN_IN.test(url.hostname),
        (route) => sendWithToken(route, wayIn),
      );
      await use();
      // A page may still be loading things when a check ends; those are nobody's failure.
      await context.unrouteAll({ behavior: "ignoreErrors" });
    },
    { auto: true },
  ],
});
