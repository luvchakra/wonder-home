import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { type BrowserContext, expect, type Page } from "@playwright/test";

import { test } from "./own-address";
import { streamed } from "./streaming";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";

/**
 * Logging out works from every place it is offered: the avatar menu (the
 * header's on a phone, the sidebar card's on a computer), More, and Profile.
 * The avatar menu's once did nothing (the 2026-11-22 defect: the item was a
 * <form> inside a Radix menu item, the menu unmounted it on select and the
 * browser never posted it).
 *
 * Each test signs its own fresh member in (logging out ends every session the
 * member has, so tests can't share one), logs out, and expects the server
 * action's POST, no auth cookie, the session refused by the auth server, and
 * signed-in pages that ask for sign-in, the Back button included.
 * Needs a real Supabase project (E2E_SUPABASE_URL, _PUBLISHABLE_KEY,
 * _SERVICE_ROLE_KEY); the member and household are deleted afterwards.
 */

const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
const E2E_EMAIL_DOMAIN = "e2e.wonderhome-test.internal";
const AUTH_COOKIE = /^sb-.*-auth-token/;

/** Every place "log out" is offered: the screen it is on, and how a person reaches the button there. */
const PLACES: { name: string; path: string; button: (page: Page) => Promise<ReturnType<Page["getByRole"]>> }[] = [
  {
    name: "the avatar menu",
    path: "/",
    button: async (page) => {
      await page.getByRole("button", { name: /Account menu$/ }).filter({ visible: true }).first().click();
      return page.getByRole("menuitem", { name: "Log out" });
    },
  },
  { name: "More", path: "/more", button: async (page) => page.getByRole("main").getByRole("button", { name: "Sign out" }) },
  { name: "Profile", path: "/settings/profile", button: async (page) => page.getByRole("main").getByRole("button", { name: "Log out" }) },
];

/** The access token @supabase/ssr keeps in the auth cookie, which it may split into `.0`, `.1`, … */
async function accessToken(context: BrowserContext): Promise<string> {
  const value = (await context.cookies())
    .filter((cookie) => AUTH_COOKIE.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
    .map((cookie) => cookie.value)
    .join("");
  const session = JSON.parse(Buffer.from(value.replace(/^base64-/, ""), "base64url").toString("utf8")) as { access_token: string };
  return session.access_token;
}

test.describe("Logging out", () => {
  test.skip(!url || !anonKey || !serviceKey, "needs a real Supabase project: E2E_SUPABASE_URL, _PUBLISHABLE_KEY, _SERVICE_ROLE_KEY");

  let admin: SupabaseClient;
  let userId = "";
  let email = "";
  let password = "";

  test.beforeEach(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    email = `signout-${Date.now()}-${randomBytes(4).toString("hex")}@${E2E_EMAIL_DOMAIN}`;
    password = `E2e!${randomBytes(18).toString("base64url")}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "Sign Out" } });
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

  /** Signs the fresh member in and makes their household. */
  async function signIn(page: Page, { household = true } = {}): Promise<void> {
    await page.goto("/sign-in");
    await streamed(page);
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/sign-in/, { timeout: SIGN_IN_TIMEOUT });

    if (!household) return;

    const made = await page.request.post("/api/v1/households", { data: { householdName: "Sign Out Home", displayName: "Sign Out" } });
    expect(made.ok(), await made.text()).toBe(true);
  }

  for (const place of PLACES) {
    test(`from ${place.name} ends the session, and signed-in pages ask for sign-in`, async ({ page, context }) => {
      await signIn(page);

      await page.goto(place.path);
      await streamed(page);
      const token = await accessToken(context);
      expect((await admin.auth.getUser(token)).data.user?.id, "signed in before logging out").toBe(userId);

      const logOut = await place.button(page);
      await expect(logOut).toBeVisible();
      const posted = page.waitForRequest((request) => request.method() === "POST" && Boolean(request.headers()["next-action"]));
      await logOut.click();
      await posted;

      await expect.poll(async () => (await context.cookies()).filter((cookie) => AUTH_COOKIE.test(cookie.name) && cookie.value).length).toBe(0);
      await expect(page).toHaveURL(/\/$|\/sign-in/);
      // The landing page, not Home still on screen.
      await expect(page.getByRole("button", { name: /Account menu$/ })).toHaveCount(0);
      // Ended at the auth server too, so a copy of the session can't be renewed.
      expect((await admin.auth.getUser(token)).data.user).toBeNull();

      await page.goto("/today");
      await expect(page).toHaveURL(/\/sign-in\?next=%2Ftoday/);
      await page.goto("/settings/profile");
      await expect(page).toHaveURL(/\/sign-in\?next=%2Fsettings%2Fprofile/);
      expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    });
  }

  test("Back after logging out never shows the signed-in screen again", async ({ page }) => {
    await signIn(page);

    await page.goto("/more");
    await streamed(page);
    await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fmore/);
    await expect(page.getByText("Sign Out Home")).toHaveCount(0);
  });

  test("from Set up your household, before there is one to reach a menu from", async ({ page, context }) => {
    await signIn(page, { household: false });
    await expect(page).toHaveURL(/\/welcome$/);
    await streamed(page);
    await page.getByRole("button", { name: "Log out" }).click();
    await expect.poll(async () => (await context.cookies()).filter((cookie) => AUTH_COOKIE.test(cookie.name) && cookie.value).length).toBe(0);
    await page.goto("/welcome");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fwelcome/);
  });
});
