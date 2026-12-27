import { expect } from "@playwright/test";

import { test } from "./site";

/**
 * Safe on the live site: every check reads, signed out. Nothing is typed,
 * submitted, sent or saved, so no household and no person is touched.
 */

test("the version asked for is the one answering", async ({ request }) => {
  const response = await request.get("/api/version");
  expect(response.status()).toBe(200);
  const { version } = (await response.json()) as { version: string | null };
  expect(version).toMatch(/^[0-9a-f]{12}$/);
  const wanted = process.env.RELEASE_VERSION?.slice(0, 12);
  if (wanted) expect(version).toBe(wanted);
});

test("the app and its database are ready", async ({ request }) => {
  const response = await request.get("/api/v1/health/ready");
  expect(response.status()).toBe(200);
});

test("the landing page opens and offers the way in", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator('a[href^="/sign-in"]').filter({ visible: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("every script carries the page's nonce, and opening a page asks the server for little", async ({ page, request }) => {
  // Without the nonce a browser reported every script to the server, up to 87 calls a page view (docs/vercel-usage.md).
  const html = await (await request.get("/")).text();
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((tag) => !/\bnonce="[^"]+"/.test(tag))).toEqual([]);

  const asked: string[] = [];
  page.on("request", (one) => {
    const { pathname } = new URL(one.url());
    if (!pathname.startsWith("/_next/static/") && !/\.\w+$/.test(pathname)) asked.push(`${one.method()} ${pathname}`);
  });
  await page.goto("/");
  await page.waitForTimeout(3_000);
  expect(asked.length, asked.join(", ")).toBeLessThanOrEqual(15);
});

test("the sign-in and sign-up forms are there", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.locator('input[name="email"]').first()).toBeVisible();
  await expect(page.locator('input[name="password"]').first()).toBeVisible();
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
});

test("a stranger is asked to sign in, and told nothing", async ({ page, request }) => {
  await page.goto("/today");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Ftoday/);
  expect((await request.get("/api/v1/me")).status()).toBe(401);
  expect((await request.get("/api/v1/households")).status()).toBe(401);
});
