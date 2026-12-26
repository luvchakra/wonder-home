import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect } from "@playwright/test";

import { streamed } from "../e2e/streaming";
import { testSiteHeaders } from "../scripts/release-way-in.mjs";
import { test } from "./site";

/**
 * A made-up person on the test site: signs in, makes a household, opens the
 * main screens and logs out. The account and household are this test's own and
 * are deleted at the end, so the sample family and the shared test sign-ins
 * are never read or changed. Runs only on the test site (playwright.release.config.ts).
 */
const TEST_PROJECT = "nqadkrxwzivnpqtolloq";
const url = process.env.TEST_SUPABASE_URL ?? "";
const serviceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY ?? "";

let admin: SupabaseClient;
let userId = "";
let email = "";
let password = "";

test.beforeEach(async () => {
  if (!url.includes(TEST_PROJECT) || !serviceKey) throw new Error("TEST_SUPABASE_URL and TEST_SUPABASE_SERVICE_ROLE_KEY must be the test project's.");
  admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  email = `release-${Date.now()}-${randomBytes(4).toString("hex")}@e2e.wonderhome-test.internal`;
  password = `E2e!${randomBytes(18).toString("base64url")}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "Release Check" } });
  if (created.error) throw created.error;
  userId = created.data.user.id;
});

test.afterEach(async () => {
  if (!userId) return;
  const { data } = await admin.from("household_members").select("household_id").eq("profile_id", userId);
  for (const row of data ?? []) {
    const { error } = await admin.from("households").delete().eq("id", row.household_id);
    if (error) throw new Error(`The check's household was left behind: ${error.message}`);
  }
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) throw new Error(`The check's account was left behind: ${error.message}`);
  userId = "";
});

test("a new member signs in, makes a home, opens every main screen and logs out", async ({ page, baseURL }) => {
  await page.goto("/sign-in");
  await streamed(page);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, { timeout: 30_000 });

  const made = await page.request.post("/api/v1/households", { data: { householdName: "Release Check Home", displayName: "Release Check" }, headers: await testSiteHeaders(baseURL), maxRedirects: 0 });
  expect(made.ok(), await made.text()).toBe(true);

  for (const path of ["/", "/today", "/ai", "/more", "/settings/profile"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    await streamed(page);
    await expect(page, path).not.toHaveURL(/\/(sign-in|welcome)/);
    await expect(page.getByRole("main").first(), path).toBeVisible();
  }

  await page.getByRole("main").getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/$|\/sign-in/);
  await page.goto("/today");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Ftoday/);
});
