import { randomBytes } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

import { test } from "./own-address";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";
import { open } from "./streaming";

/**
 * Where a new member came from (HOME-99) is noted in the tab, saved once when
 * they join, and never changed by a later visit.
 *
 * Needs a real Supabase project (E2E_SUPABASE_URL, _PUBLISHABLE_KEY,
 * _SERVICE_ROLE_KEY) and the app holding its service key
 * (E2E_SERVER_SERVICE_KEY=1); the accounts are deleted afterwards.
 */

const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;

const kept = (page: Page) => page.evaluate(() => window.sessionStorage.getItem("wh-visit-source"));

test.describe("Where a new member came from", () => {
  test.skip(!url || !anonKey || !serviceKey || process.env.E2E_SERVER_SERVICE_KEY !== "1", "needs a real Supabase project the app holds the service key of");

  let email = "";
  let password = "";

  test.beforeEach(() => {
    email = `source-${Date.now()}-${randomBytes(4).toString("hex")}@e2e.wonderhome-test.internal`;
    password = `E2e!${randomBytes(18).toString("base64url")}`;
  });

  /** What was saved, read as the person themselves. */
  const saved = async () => {
    const own = createClient(url!, anonKey!, { auth: { persistSession: false } });
    await own.auth.signInWithPassword({ email, password });
    const { data } = await own.from("member_sources").select("source, medium, campaign, landing");
    return data;
  };

  test.afterEach(async () => {
    const own = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { data } = await own.auth.signInWithPassword({ email, password });
    if (data.user) await createClient(url!, serviceKey!, { auth: { persistSession: false } }).auth.admin.deleteUser(data.user.id);
  });

  test("an email sign-up carries it, and the tab forgets it", async ({ page, context }) => {
    await page.goto("/?utm_source=youtube&utm_medium=video&utm_campaign=wh-p1");
    await expect.poll(() => kept(page)).toContain("youtube");
    // A later page, and other tags in the same tab, change nothing.
    await open(page, "/sign-up?utm_source=reddit");
    expect(await kept(page)).toContain("youtube");
    expect(JSON.stringify(await context.cookies())).not.toContain("youtube");

    await page.locator('input[name="displayName"]').fill("Asha");
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('form:has(input[name="displayName"]) button[type="submit"]').click();
    await page.waitForURL(/\/welcome/, { timeout: SIGN_IN_TIMEOUT });

    expect(await saved()).toEqual([{ source: "youtube", medium: "video", campaign: "wh-p1", landing: "/" }]);
    await expect.poll(() => kept(page)).toBeNull();
  });

  test("a first sign-in in the same tab hands it over once, as after Google", async ({ page, browser }) => {
    await createClient(url!, serviceKey!, { auth: { persistSession: false } }).auth.admin.createUser({ email, password, email_confirm: true });
    const signIn = async (on: Page, from: string) => {
      await on.goto(from);
      await expect.poll(() => kept(on)).not.toBeNull();
      await open(on, "/sign-in");
      await on.locator('input[name="email"]').fill(email);
      await on.locator('input[name="password"]').fill(password);
      await on.locator('form:has(input[name="password"]) button[type="submit"]').click();
      await on.waitForURL(/\/welcome/, { timeout: SIGN_IN_TIMEOUT });
      await expect.poll(() => kept(on)).toBeNull();
    };

    await signIn(page, "/legal?utm_source=ig&utm_medium=social&utm_content=link_in_bio");
    const first = [{ source: "instagram", medium: "profile", campaign: "bio", landing: "/legal" }];
    expect(await saved()).toEqual(first);

    const again = await browser.newContext({ baseURL: new URL(page.url()).origin });
    await signIn(await again.newPage(), "/?utm_source=facebook");
    await again.close();
    expect(await saved()).toEqual(first);
  });
});
