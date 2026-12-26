import { test as base, type Route } from "@playwright/test";

import { TEST_HOST, testSiteHeaders } from "../scripts/release-way-in.mjs";

/**
 * Sends a page's request with the token. A browser repeats an added header after
 * a redirect, so a page that answers with one is followed here first: only when
 * every step stays on the same site does the browser go with the token. A
 * redirect that leaves the site is handed back bare. Anything but a read is sent once.
 */
export async function sendWithToken(route: Route, headersFor: (address: string) => Promise<Record<string, string>>): Promise<void> {
  const request = route.request();
  const { origin } = new URL(request.url());
  const headers = { ...(await request.allHeaders()), ...(await headersFor(request.url())) };
  let url = request.url();
  for (let hops = 0; ; hops += 1) {
    const response = await route.fetch({ url, headers, maxRedirects: 0 });
    const to = response.status() >= 300 && response.status() < 400 ? response.headers().location : undefined;
    if (!to || request.method() !== "GET") return hops ? route.continue({ headers }) : route.fulfill({ response });
    url = new URL(to, url).href;
    if (new URL(url).origin !== origin || hops >= 5) return route.fulfill({ status: 302, headers: { location: url } });
  }
}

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
        (route) => sendWithToken(route, testSiteHeaders),
      );
      await use();
    },
    { auto: true },
  ],
});
