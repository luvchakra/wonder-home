import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect } from "@playwright/test";

import { freePeriodOpen } from "../packages/core/src/billing/free-period";
import { test } from "./own-address";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";
import { streamed } from "./streaming";

/**
 * Somebody new makes a home, and finds what the landing page told them about
 * (20-013): while WonderHome is free it starts on Pro, so Meals and Bills open.
 *
 * Needs a real Supabase project, and skips otherwise.
 */
const url = process.env.E2E_SUPABASE_URL;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;

test.describe("a new home", () => {
  test.skip(!url || !serviceKey, "needs a real Supabase project");
  test.skip(!freePeriodOpen(), "the free period is over");

  let admin: SupabaseClient;
  let person = "";
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `new-home-${stamp}@e2e.wonderhome-test.internal`;
  const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;
  const homeName = `E2E New ${stamp}`;

  test.beforeAll(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "E2E Newcomer" } });
    if (error) throw error;
    person = data.user.id;
  });

  test.afterAll(async () => {
    await admin.from("households").delete().eq("name", homeName);
    if (person) await admin.auth.admin.deleteUser(person);
  });

  test("starts on Pro, with meals and bills there from the first minute", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/sign-in");
    await streamed(page);
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome/, { timeout: SIGN_IN_TIMEOUT });

    await page.locator('input[name="householdName"]').fill(homeName);
    await page.locator('input[name="displayName"]').fill("Asha");
    await page.locator('main button[type="submit"], form button[type="submit"]').first().click();
    await expect(page).toHaveURL(/\/onboarding/, { timeout: 30_000 });

    const { data: home } = await admin.from("households").select("id, household_subscriptions(plan_key, status)").eq("name", homeName).single();
    expect(home?.household_subscriptions).toMatchObject({ plan_key: "pro", status: "active" });

    for (const path of ["/meals", "/bills"]) {
      await page.goto(path);
      await streamed(page);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page.getByText(/(part of|in) this plan/i)).toHaveCount(0);
    }
  });
});
