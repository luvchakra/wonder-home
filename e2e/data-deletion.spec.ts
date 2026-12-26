import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

import { test } from "./own-address";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";
import { streamed } from "./streaming";

/**
 * Handing over ownership, then having your data deleted.
 *
 * Against a fresh QA household made here and deleted afterwards (never a real
 * home): the owner is told to hand over first and can, on the same screen; then
 * asks for their data to be deleted; and once the countdown is over (moved up
 * here, not waited for) their contact details, health record and sign-in are
 * gone while the other member's are not.
 *
 * And an owner with nobody to hand over to: the same request closes the home.
 *
 * Needs a real Supabase project with the deletion migration, and the server's
 * service key (E2E_SERVER_SERVICE_KEY=1), and skips otherwise.
 */
const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
const E2E_EMAIL_DOMAIN = "e2e.wonderhome-test.internal";

test.describe("the owner hands over, then has their data deleted", () => {
  test.skip(!url || !anonKey || !serviceKey || process.env.E2E_SERVER_SERVICE_KEY !== "1", "needs a real Supabase project and the server's service key");

  let admin: SupabaseClient;
  const ids = { owner: "", other: "", household: "", ownerMember: "", otherMember: "" };
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ownerEmail = `delete-owner-${stamp}@${E2E_EMAIL_DOMAIN}`;
  const otherEmail = `delete-other-${stamp}@${E2E_EMAIL_DOMAIN}`;
  const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;

  const must = <T extends { error: unknown }>(result: T): T => {
    if (result.error) throw result.error;
    return result;
  };

  test.beforeAll(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    ids.owner = must(await admin.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true, user_metadata: { display_name: "E2E Leaver" } })).data.user!.id;
    ids.other = must(await admin.auth.admin.createUser({ email: otherEmail, password, email_confirm: true, user_metadata: { display_name: "E2E Stayer" } })).data.user!.id;

    const asOwner = createClient(url!, anonKey!, { auth: { persistSession: false } });
    must(await asOwner.auth.signInWithPassword({ email: ownerEmail, password }));
    const made = must(await asOwner.rpc("create_household", { p_household_name: `E2E Delete ${stamp.slice(-6)}`, p_display_name: "E2E Leaver", p_timezone: "Asia/Kolkata" }).select().single());
    ({ household_id: ids.household, member_id: ids.ownerMember } = made.data as { household_id: string; member_id: string });

    must(await admin.from("profiles").upsert({ id: ids.other, display_name: "E2E Stayer" }));
    ids.otherMember = must(await admin.from("household_members").insert({ household_id: ids.household, profile_id: ids.other, member_type: "adult", display_name: "E2E Stayer" }).select("id").single()).data!.id as string;
    must(await admin.from("household_roles").insert({ household_id: ids.household, member_id: ids.otherMember, role: "adult" }));
    for (const [member, phone] of [[ids.ownerMember, "+919800000101"], [ids.otherMember, "+919800000102"]]) {
      must(await admin.from("household_member_phones").insert({ household_id: ids.household, member_id: member, phone }));
      must(await admin.from("health_records").insert({ household_id: ids.household, member_id: member, label: "E2E report", record_type: "lab_result", file_path: `${ids.household}/${member}.pdf` }));
    }
  });

  test.afterAll(async () => {
    if (ids.household) await admin.from("households").delete().eq("id", ids.household);
    if (ids.owner) await admin.auth.admin.deleteUser(ids.owner);
    if (ids.other) await admin.auth.admin.deleteUser(ids.other);
  });

  const count = async (table: string, member: string) => must(await admin.from(table).select("*", { count: "exact", head: true }).eq("member_id", member)).count;
  const section = (page: Page, id: string) => page.locator(`section#${id}`).filter({ visible: true });

  test("hand over, ask, and be gone; the other person keeps everything", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/settings/privacy");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await streamed(page);
    await page.locator('input[name="email"]').fill(ownerEmail);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL((at) => at.pathname === "/settings/privacy", { timeout: SIGN_IN_TIMEOUT });

    // The owner can't ask yet, and the way to hand over is right there.
    await expect(section(page, "delete")).toContainText("hand over ownership above first");
    await expect(section(page, "delete").getByRole("button", { name: "Ask for my data to be deleted" })).toHaveCount(0);
    const ownership = section(page, "ownership");
    await ownership.getByLabel("New owner").selectOption({ label: "E2E Stayer" });
    await ownership.locator('input[name="password"]').fill("not-the-password");
    await ownership.getByRole("button", { name: "Make them the owner" }).click();
    await expect(ownership).toContainText("That isn't your WonderHome password");
    await ownership.getByLabel("New owner").selectOption({ label: "E2E Stayer" });
    await ownership.locator('input[name="password"]').fill(password);
    await ownership.getByRole("button", { name: "Make them the owner" }).click();
    await expect(section(page, "ownership")).toContainText("Ownership has been handed over");
    expect(must(await admin.from("households").select("owner_member_id").eq("id", ids.household).single()).data).toEqual({ owner_member_id: ids.otherMember });

    // Now the deletion can be asked for.
    const deletion = section(page, "delete");
    await expect(deletion).toContainText("What goes:");
    await expect(deletion).toContainText("What stays,");
    await deletion.locator('input[name="password"]').fill(password);
    await deletion.getByRole("button", { name: "Confirm it is me" }).click();
    await deletion.getByRole("checkbox").check();
    await deletion.getByRole("button", { name: "Ask for my data to be deleted" }).click();
    await expect(section(page, "delete")).toContainText("Your data is due to be deleted on");
    expect(await count("household_member_phones", ids.ownerMember)).toBe(1);

    // The countdown, moved up for this made-up person only.
    const request = must(await admin.from("privacy_requests").update({ acts_at: new Date(Date.now() - 60_000).toISOString() }).eq("subject_member_id", ids.ownerMember).eq("kind", "deletion").select("id").single()).data!;
    must(await admin.rpc("fulfill_member_deletion", { p_request_id: request.id }));

    for (const table of ["household_member_phones", "health_records"]) {
      expect(await count(table, ids.ownerMember), table).toBe(0);
      expect(await count(table, ids.otherMember), table).toBe(1);
    }
    expect((await admin.auth.admin.getUserById(ids.owner)).data.user).toBeNull();
    expect((await admin.auth.admin.getUserById(ids.other)).data.user?.email).toBe(otherEmail);
    const again = await createClient(url!, anonKey!, { auth: { persistSession: false } }).auth.signInWithPassword({ email: ownerEmail, password });
    expect(again.error).not.toBeNull();
  });
});

test.describe("an owner with nobody to hand over to closes the home", () => {
  test.skip(!url || !anonKey || !serviceKey || process.env.E2E_SERVER_SERVICE_KEY !== "1", "needs a real Supabase project and the server's service key");

  let admin: SupabaseClient;
  const ids = { owner: "", household: "" };
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `close-home-${stamp}@${E2E_EMAIL_DOMAIN}`;
  const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;

  test.beforeAll(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const made = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "E2E Solo" } });
    if (made.error) throw made.error;
    ids.owner = made.data.user.id;
    const asOwner = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const signedIn = await asOwner.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    const home = await asOwner.rpc("create_household", { p_household_name: `E2E Close ${stamp.slice(-6)}`, p_display_name: "E2E Solo", p_timezone: "Asia/Kolkata" }).select().single();
    if (home.error) throw home.error;
    ids.household = (home.data as { household_id: string }).household_id;
    const bill = await admin.from("obligations").insert({ household_id: ids.household, name: "E2E electricity" });
    if (bill.error) throw bill.error;
    const file = await admin.storage.from("home-send").upload(`${ids.household}/bill.pdf`, new Blob(["%PDF-1.4"], { type: "application/pdf" }), { contentType: "application/pdf" });
    if (file.error) throw file.error;
  });

  test.afterAll(async () => {
    if (ids.household) await admin.from("households").delete().eq("id", ids.household);
    if (ids.owner) await admin.auth.admin.deleteUser(ids.owner).catch(() => undefined);
  });

  test("confirm, ask, and the home and sign-in are gone", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("/settings/privacy");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await streamed(page);
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL((at) => at.pathname === "/settings/privacy", { timeout: SIGN_IN_TIMEOUT });

    const section = page.locator("section#delete").filter({ visible: true });
    await expect(section).toContainText("closes this home for good");
    await section.locator('input[name="password"]').fill(password);
    await section.getByRole("button", { name: "Confirm it is me" }).click();
    const ask = section.getByRole("button", { name: "Ask for my data to be deleted" });
    await expect(section.locator('input[name="password"]')).toHaveCount(0);
    await section.getByLabel(/this home and everything in it is gone/).check();
    await ask.click();
    await expect(section).toContainText("nothing is deleted until you hand over ownership or cancel the plan");

    const due = await admin.from("privacy_requests").update({ acts_at: new Date(Date.now() - 60_000).toISOString() }).eq("household_id", ids.household).eq("kind", "deletion").eq("status", "pending").select("id").single();
    if (due.error) throw due.error;
    const done = await admin.rpc("fulfill_member_deletion", { p_request_id: due.data.id });
    expect(done.error).toBeNull();
    expect(done.data).toMatchObject({ home_closed: true, account_deleted: true });

    const home = await admin.from("households").select("name, status").eq("id", ids.household).single();
    expect(home.data).toEqual({ name: "Closed home", status: "closed" });
    expect((await admin.from("obligations").select("*", { count: "exact", head: true }).eq("household_id", ids.household)).count).toBe(0);
    expect((await admin.from("privacy_file_removals").select("path").eq("household_id", ids.household)).data).toEqual([{ path: `${ids.household}/bill.pdf` }]);
    expect((await admin.auth.admin.getUserById(ids.owner)).data.user).toBeNull();
    const again = await createClient(url!, anonKey!, { auth: { persistSession: false } }).auth.signInWithPassword({ email, password });
    expect(again.error).not.toBeNull();
  });
});
