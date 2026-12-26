import { expect } from "@playwright/test";

import { test } from "./own-address";

/**
 * Shell smoke tests. These guard the contract in design/UI-UX-REQUIREMENTS-v3.md
 * — five primary information areas, present at every viewport — and the route
 * gate armed in story 00-008.
 *
 * Signed out, "/" is the landing page. Every personal area, the AI assistant
 * included, is gated and remembers where the visitor was going.
 */
const GATED_AREAS = [
  "/today",
  "/calendar",
  "/ai",
  "/family",
  "/more",
  "/household/home",
  "/household/responsibilities",
  "/settings/connections",
  "/school",
  "/groceries",
  "/meals",
  "/bills",
  "/househelper",
  "/notifications",
  "/certification",
  "/settings",
  "/settings/privacy",
  "/settings/ai",
  "/settings/plan",
];

test("a personal area sends an anonymous visitor to sign in, remembering the destination", async ({ page }) => {
  for (const path of GATED_AREAS) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(path).replace(/\//g, "%2F")}$`));
  }
});

test("folded screens send a visitor on to their one home (design/UI-SIMPLIFICATION-v1.md)", async ({ page }) => {
  for (const [from, to] of [
    ["/household/members", "/family"],
    ["/household/notifications", "/settings/notifications"],
    ["/household/delivery", "/settings/notifications"],
    ["/household/integrations", "/settings/connections"],
    ["/household/connections", "/settings/connections"],
    ["/settings/whatsapp", "/settings/connections"],
    ["/settings/voice-assistants", "/settings/connections"],
    ["/household", "/settings"],
    ["/household/address", "/settings"],
    ["/household/activity", "/settings"],
    ["/family/events/00000000-0000-4000-8000-000000000000", "/calendar/events/00000000-0000-4000-8000-000000000000"],
  ]) {
    await page.goto(from);
    // No end anchor: a redirect to a section keeps its #fragment through the sign-in hop.
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=${encodeURIComponent(to).replace(/\//g, "%2F")}(#|$)`));
  }
});

test("the old school route still lands somewhere sensible", async ({ page }) => {
  await page.goto("/household/school");
  // Gated first; a signed-in member is then redirected on to /school.
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhousehold%2Fschool/);
});

test("keyboard users reach main content before anything else", async ({ page }) => {
  await page.goto("/");
  // The skip link is the first focusable thing in the document; wait for the
  // page to settle so the first Tab is measured against the finished DOM.
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.waitFor({ state: "attached" });
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused({ timeout: 10_000 });
});

test("the sign-in screen carries the brand and one task", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { level: 1, name: "Welcome back!" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  // No product navigation on a signed-out screen.
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
});

test("every response carries the baseline security headers", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response?.headers() ?? {};

  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers).not.toHaveProperty("x-powered-by");
});

test("the app is installable: a manifest and an icon are served", async ({ request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({ name: "WonderHome", display: "standalone" });

  const icon = await request.get("/icon.svg");
  expect(icon.status()).toBe(200);
});
