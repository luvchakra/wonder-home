import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

import { test } from "./own-address";
import { streamed } from "./streaming";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";

/**
 * Changing a password while signed in needs the current one (HUB-18), and the
 * page the reset email opens is no way round that (HOME-41), while a fresh
 * emailed link still works for someone who forgot theirs.
 *
 * Needs a real Supabase project (E2E_SUPABASE_URL, _PUBLISHABLE_KEY,
 * _SERVICE_ROLE_KEY) and the app holding its service key
 * (E2E_SERVER_SERVICE_KEY=1); the member and household are deleted afterwards.
 */

const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
const E2E_EMAIL_DOMAIN = "e2e.wonderhome-test.internal";
const newPassword = () => `E2e!${randomBytes(18).toString("base64url")}`;

test.describe("Changing a password", () => {
  test.skip(
    !url || !anonKey || !serviceKey || process.env.E2E_SERVER_SERVICE_KEY !== "1",
    "needs a real Supabase project the app holds the service key of: E2E_SUPABASE_URL, _PUBLISHABLE_KEY, _SERVICE_ROLE_KEY, E2E_SERVER_SERVICE_KEY=1",
  );

  let admin: SupabaseClient;
  let userId = "";
  let email = "";
  let password = "";

  test.beforeEach(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    email = `password-${Date.now()}-${randomBytes(4).toString("hex")}@${E2E_EMAIL_DOMAIN}`;
    password = newPassword();
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "Pass Word" } });
    if (created.error) throw created.error;
    userId = created.data.user.id;
  });

  test.afterEach(async () => {
    if (!userId) return;
    const { data } = await admin.from("household_members").select("household_id").eq("profile_id", userId);
    for (const row of data ?? []) await admin.from("households").delete().eq("id", row.household_id);
    await admin.auth.admin.deleteUser(userId);
    userId = "";
  });

  async function signIn(page: Page): Promise<void> {
    await page.goto("/sign-in");
    await streamed(page);
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/sign-in/, { timeout: SIGN_IN_TIMEOUT });
    const made = await page.request.post("/api/v1/households", { data: { householdName: "Password Home", displayName: "Pass Word" } });
    expect(made.ok(), await made.text()).toBe(true);
  }

  /** A session of theirs on another device. */
  async function elsewhere() {
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return { alive: async () => Boolean((await admin.auth.getUser(data.session.access_token)).data.user) };
  }

  const works = async (value: string) => !(await createClient(url!, anonKey!, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password: value })).error;

  async function fill(page: Page, current: string, next: string, confirm = next): Promise<void> {
    await page.locator('input[name="current"]').fill(current);
    await page.locator('input[name="password"]').fill(next);
    await page.locator('input[name="confirm"]').fill(confirm);
    await page.getByRole("button", { name: "Save new password" }).click();
  }

  test("from Profile, only with the current one, and signs other devices out", async ({ page }) => {
    await signIn(page);
    const other = await elsewhere();
    const next = newPassword();

    await page.goto("/settings/profile");
    await streamed(page);
    await page.getByRole("main").getByRole("link", { name: /Change password/ }).click();
    await expect(page).toHaveURL(/\/settings\/password$/);
    await streamed(page);
    const alert = page.locator("[data-wh-alert]");

    await fill(page, "not-the-password", next);
    await expect(alert).toContainText("That isn't your current password");
    expect(await works(next)).toBe(false);

    await fill(page, password, next, `${next}x`);
    await expect(alert).toContainText("do not match");
    expect(await works(next)).toBe(false);

    expect(await other.alive()).toBe(true);
    await fill(page, password, next);
    await expect(alert).toContainText("Your password is changed");
    expect(await other.alive()).toBe(false);
    expect(await works(next)).toBe(true);
    expect(await works(password)).toBe(false);

    // Still signed in here.
    await page.goto("/settings/profile");
    await expect(page).toHaveURL(/\/settings\/profile$/);
  });

  test("guessing the current password is stopped after five tries", async ({ page }) => {
    await signIn(page);
    await page.goto("/settings/password");
    await streamed(page);
    const next = newPassword();
    for (let guess = 0; guess < 5; guess += 1) {
      const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/settings/password"));
      await fill(page, `guess-${guess}`, next);
      await answered;
      await expect(page.getByRole("button", { name: "Save new password" })).toBeEnabled();
    }
    // Even the right one now waits.
    await fill(page, password, next);
    await expect(page.locator("[data-wh-alert]")).toContainText("Too many tries");
    expect(await works(next)).toBe(false);
  });

  test("the reset page asks a signed-in person for the current one", async ({ page }) => {
    await signIn(page);
    await page.goto("/reset-password");
    await expect(page).toHaveURL(/\/settings\/password$/);
    await streamed(page);
    await expect(page.locator('input[name="current"]')).toBeVisible();
  });

  test.describe("from an emailed link", () => {
    // The callback answers at the server's own name for itself, which is where its cookies must be.
    test.use({ baseURL: `http://localhost:${process.env.PLAYWRIGHT_PORT ?? 3100}` });

    test("a fresh reset link sets a new one without the old, once", async ({ page }) => {
      const other = await elsewhere();
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
      if (error) throw error;
      const next = newPassword();

      await page.goto(`/auth/callback?token_hash=${data.properties.hashed_token}&type=recovery&next=%2Freset-password`);
      await expect(page).toHaveURL(/\/reset-password$/);
      await streamed(page);
      await page.locator('input[name="password"]').fill(next);
      await page.locator('input[name="confirm"]').fill(next);
      await page.getByRole("button", { name: "Save new password" }).click();

      // Signed in, with no household yet.
      await expect(page).not.toHaveURL(/\/(reset-password|sign-in)/, { timeout: SIGN_IN_TIMEOUT });
      expect(await works(next)).toBe(true);
      expect(await works(password)).toBe(false);
      expect(await other.alive()).toBe(false);

      // The link's proof is used up: the page now asks for the current password.
      const made = await page.request.post("/api/v1/households", { data: { householdName: "Password Home", displayName: "Pass Word" } });
      expect(made.ok(), await made.text()).toBe(true);
      await page.goto("/reset-password");
      await expect(page).toHaveURL(/\/settings\/password$/);
    });
  });
});
