import { test as base } from "@playwright/test";

/**
 * Playwright's `test`, let through Vercel's sign-in on the test site.
 *
 * There is no stored key. GitHub signs a token saying "this is wonder-home's
 * release workflow, on main", good for a few minutes, and Vercel's Trusted
 * Sources lets that workflow through and nobody else (docs/releases.md). The
 * token goes only to the test site's own address, never to another host a page
 * calls, Supabase among them, and is never printed.
 */
const TEST_HOST = "test.home.wonderapps.biz";
const HEADER = "x-vercel-trusted-oidc-idp-token";
const AUDIENCE = "https://github.com/luvchakra";

let kept: { token: string; renewAt: number } | null = null;

async function token(): Promise<string | null> {
  const ask = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const pass = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!ask || !pass) return null;
  if (kept && Date.now() < kept.renewAt) return kept.token;

  const answer = await fetch(`${ask}&audience=${encodeURIComponent(AUDIENCE)}`, { headers: { authorization: `Bearer ${pass}` } });
  if (!answer.ok) throw new Error(`GitHub gave no token: ${answer.status}`);
  const { value } = (await answer.json()) as { value: string };
  if (process.env.CI) console.log(`::add-mask::${value}`);
  const { exp } = JSON.parse(Buffer.from(value.split(".")[1]!, "base64url").toString("utf8")) as { exp: number };
  kept = { token: value, renewAt: exp * 1000 - 90_000 };
  return value;
}

/** The header that lets a request in, for the test site alone; nothing for any other address. */
export async function wayIn(address: string | undefined): Promise<Record<string, string>> {
  if (!address || new URL(address).hostname !== TEST_HOST) return {};
  const value = await token();
  return value ? { [HEADER]: value } : {};
}

export const test = base.extend<{ letIn: void }>({
  // A redirect is answered to the test, not followed, so the header can't travel to another site.
  request: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({ baseURL, extraHTTPHeaders: await wayIn(baseURL), maxRedirects: 0 });
    await use(context);
    await context.dispose();
  },
  letIn: [
    async ({ context }, use) => {
      await context.route(
        (url) => url.hostname === TEST_HOST,
        async (route) => route.continue({ headers: { ...(await route.request().allHeaders()), ...(await wayIn(route.request().url())) } }),
      );
      await use();
    },
    { auto: true },
  ],
});
