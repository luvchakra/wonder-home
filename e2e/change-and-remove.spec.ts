import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

import { test } from "./own-address";
import { open } from "./streaming";

/**
 * What a person has recorded can be put right or taken off again (CLAUDE.md
 * rule 12): a note emptied, a food preference, a helper's day away, an
 * appointment's time, a checkup months ahead, and a class that repeats
 * (HOME-61 to HOME-66). Needs a real Supabase project, like screens.spec.ts.
 */
const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

test.describe("everything recorded can be changed or removed", () => {
  test.skip(!url || !anonKey || !serviceKey, "needs a real Supabase project: E2E_SUPABASE_URL, _PUBLISHABLE_KEY, _SERVICE_ROLE_KEY");
  test.describe.configure({ mode: "default" });

  let admin: SupabaseClient;
  let userId = "";
  let home = "";
  let me = "";
  let helper = "";
  const cookies = new Map<string, string>();

  async function insert(table: string, row: Record<string, unknown>): Promise<string> {
    const { data, error } = await admin.from(table).insert({ household_id: home, ...row }).select("id").single();
    if (error) throw new Error(`seeding ${table}: ${error.message}`);
    return data.id as string;
  }
  async function stored(table: string, id: string): Promise<Record<string, unknown> | null> {
    const { data } = await admin.from(table).select("*").eq("id", id).maybeSingle();
    return data;
  }

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const email = `change-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@e2e.wonderhome-test.internal`;
    const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: "Asha E2E" } });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    const app = createServerClient(url!, anonKey!, { cookies: { getAll: () => [...cookies].map(([name, value]) => ({ name, value })), setAll: (set) => set.forEach(({ name, value }) => cookies.set(name, value)) } });
    const signedIn = await app.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    const made = await app.rpc("create_household", { p_household_name: "Change household", p_display_name: "Asha E2E", p_timezone: "Asia/Kolkata" }).select().single();
    if (made.error) throw made.error;
    home = (made.data as { household_id: string }).household_id;
    const member = await admin.from("household_members").select("id").eq("household_id", home).eq("profile_id", userId).single();
    if (member.error) throw member.error;
    me = member.data.id as string;
    const plan = await admin.from("household_subscriptions").upsert({ household_id: home, plan_key: "max", status: "active" });
    if (plan.error) throw plan.error;
    helper = await insert("household_members", { member_type: "helper", display_name: "Meena E2E", status: "active" });
  });

  test.afterAll(async () => {
    if (home) await admin.from("households").delete().eq("id", home);
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  test.beforeEach(async ({ page }) => {
    const { baseURL } = test.info().project.use;
    await page.context().addCookies([...cookies].map(([name, value]) => ({ name, value, url: baseURL! })));
  });

  /** The row that names this thing. */
  const row = (page: Page, text: string) => page.getByRole("listitem").filter({ hasText: text });

  test("emptying a health note removes it", async ({ page }) => {
    const id = await insert("health_issues", { member_id: me, label: "Sore knee", notes: "Ice it at night", status: "active", privacy_scope: "private", created_by_member_id: me });
    await open(page, "/health");
    await row(page, "Sore knee").getByRole("button", { name: "Edit Sore knee" }).click();
    await page.getByRole("dialog").getByLabel("Notes").fill("");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await stored("health_issues", id))?.notes).toBeNull();
  });

  test("an appointment is moved and corrected in one sheet", async ({ page }) => {
    const starts = `${day(5)}T05:30:00.000Z`;
    const id = await insert("health_appointments", { member_id: me, created_by_member_id: me, appointment_type: "dentist", status: "confirmed", privacy_scope: "private", starts_at: starts, ends_at: `${day(5)}T06:00:00.000Z`, provider: "Dr Mehta", facility: "Old clinic" });
    await open(page, "/health");
    await row(page, "Dentist").getByRole("button", { name: "Change appointment" }).click();
    const sheet = page.getByRole("dialog");
    // 05:30 UTC is 11:00 in the household's Kolkata.
    await expect(sheet.getByLabel("Starts")).toHaveValue(`${day(5)}T11:00`);
    await sheet.getByLabel("Starts").fill(`${day(6)}T16:30`);
    await sheet.getByLabel("Facility (optional)").fill("");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet).toBeHidden();
    expect((await stored("health_appointments", id))?.status).toBe("rescheduled");
    const { data: moved } = await admin.from("health_appointments").select("starts_at, ends_at, provider, facility").eq("rescheduled_from_id", id).single();
    expect(new Date(moved!.starts_at).toISOString()).toBe(`${day(6)}T11:00:00.000Z`);
    expect(new Date(moved!.ends_at).toISOString()).toBe(`${day(6)}T11:30:00.000Z`);
    expect(moved).toMatchObject({ provider: "Dr Mehta", facility: null });
  });

  test("a checkup months ahead and an older report are both there to open", async ({ page }) => {
    await insert("health_checkups", { member_id: me, created_by_member_id: me, label: "Yearly eye test", checkup_type: "eye_care", cadence_days: 365, next_due_on: day(200), privacy_scope: "private", status: "active" });
    for (let i = 0; i < 7; i += 1) await insert("health_records", { member_id: me, created_by_member_id: me, label: `Lab report ${i}`, record_type: "lab_result", privacy_scope: "private", status: "active", created_at: new Date(Date.now() - i * DAY).toISOString() });
    await open(page, "/health");
    const later = page.locator("#later");
    await expect(later).toContainText("Yearly eye test");
    await later.getByRole("button", { name: "Edit Yearly eye test" }).click();
    await expect(page.getByRole("dialog").getByLabel("Repeats")).toHaveValue("365");
    await page.keyboard.press("Escape");
    await expect(page.getByText("Lab report 6")).toHaveCount(0);
    await page.getByRole("link", { name: /^See all \d+$/ }).click();
    await expect(page.getByText("Lab report 6").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Show only the latest" })).toBeVisible();
  });

  test("a food preference is corrected, then taken off", async ({ page }) => {
    const id = await insert("food_preferences", { member_id: me, kind: "allergy", subject: "Penuts" });
    await open(page, "/meals?tab=preferences");
    await page.getByRole("button", { name: "Change this preference: Penuts" }).click();
    await page.getByRole("dialog").locator("input[name=subject]").fill("Peanuts");
    await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("button", { name: "Change this preference: Peanuts" })).toBeVisible();
    expect(await stored("food_preferences", id)).toMatchObject({ subject: "Peanuts", kind: "allergy", member_id: me });
    await page.getByRole("button", { name: "Change this preference: Peanuts" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove from the list" }).click();
    await expect.poll(async () => stored("food_preferences", id)).toBeNull();
  });

  test("a helper's day away is taken back", async ({ page }) => {
    const { error } = await admin.from("availability_exceptions").insert({ household_id: home, member_id: helper, on_date: day(3), available: false });
    if (error) throw new Error(error.message);
    await open(page, "/househelper?tab=schedule");
    await page.getByRole("button", { name: /^Remove: Meena E2E/ }).click();
    await expect.poll(async () => (await admin.from("availability_exceptions").select("on_date").eq("member_id", helper)).data).toEqual([]);
    await expect(page.getByRole("button", { name: /^Remove: Meena E2E/ })).toHaveCount(0);
  });

  test("a belief is corrected and another taken off, and both reach what WonderHome remembers (HOME-70)", async ({ page }) => {
    test.skip(process.env.E2E_SERVER_SERVICE_KEY !== "1", "the server writes reviews with its own key");
    const belief = async (claim: string) => {
      const memory = await insert("memories", { scope: "household", category: "fact", key: `e2e.${Math.random().toString(36).slice(2)}`, value: { statement: claim }, source_type: "conversation", confidence: 0.8, status: "learned" });
      return { memory, item: await insert("certification_items", { memory_id: memory, category: "lifestyle", claim, scope: "household", source_type: "conversation", status: "learned", risk_level: "low" }) };
    };
    const milk = await belief("Milk comes at six");
    const news = await belief("The paper comes on Sundays");
    await open(page, "/certification?tab=review");
    await page.getByText("Milk comes at six").first().click();
    await row(page, "Milk comes at six").getByLabel("Correction").fill("Milk comes at seven");
    await row(page, "Milk comes at six").getByRole("button", { name: "Correct", exact: true }).click();
    await expect.poll(async () => (await stored("memories", milk.memory))?.status).toBe("superseded");
    const { data: now } = await admin.from("memories").select("status, value").eq("household_id", home).eq("status", "confirmed").contains("value", { statement: "Milk comes at seven" });
    expect(now).toHaveLength(1);
    await open(page, "/certification?tab=review");
    await page.getByText("The paper comes on Sundays").first().click();
    await row(page, "The paper comes on Sundays").getByRole("button", { name: "Remove", exact: true }).click();
    await expect.poll(async () => (await stored("certification_items", news.item))?.status).toBe("removed");
    expect((await stored("memories", news.memory))?.status).toBe("rejected");
  });

  test("a monthly bill comes back once it is paid, on its own day (HOME-57, HOME-58)", async ({ page }) => {
    const bill = { kind: "utility", currency: "INR", amount_minor: 30_000, recurrence: "monthly", status: "received", source: "member_stated", responsible_member_id: me };
    const undated = await insert("obligations", { ...bill, name: "Newspaper" });
    const year = new Date().toISOString().slice(0, 4);
    const monthEnd = await insert("obligations", { ...bill, name: "Society dues", due_on: `${year}-01-31` });
    // The month after: a short one, with the 31st kept by the database.
    await admin.from("obligations").update({ due_on: `${year}-02-28` }).eq("id", monthEnd);
    for (const name of ["Newspaper", "Society dues"]) {
      await open(page, "/bills");
      await row(page, name).getByRole("button", { name: "Mark paid" }).first().click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "Confirm" }).click();
      await expect(sheet).toBeHidden();
    }
    await expect.poll(async () => (await admin.from("obligation_history").select("id").in("obligation_id", [undated, monthEnd])).data?.length).toBe(2);
    expect(await stored("obligations", undated)).toMatchObject({ status: "expected", due_on: null });
    expect(await stored("obligations", monthEnd)).toMatchObject({ status: "expected", due_on: `${year}-03-31`, due_day: 31 });
  });

  test("a weekly class is not over after its first week, and its invitation still opens", async ({ page }) => {
    const started = new Date(Date.now() - 20 * DAY);
    const id = await insert("family_events", { title: "Tabla class", kind: "family_time", status: "planned", owner_member_id: me, starts_at: started.toISOString(), ends_at: new Date(started.getTime() + 3_600_000).toISOString(), recurrence: { freq: "weekly" }, timezone: "Asia/Kolkata" });
    const token = `e2e${"t".repeat(24)}${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`.slice(0, 60);
    const link = await admin.from("event_invite_links").insert({ household_id: home, event_id: id, token, created_by_member_id: me });
    if (link.error) throw new Error(link.error.message);
    await open(page, `/calendar/events/${id}`);
    await expect(page.getByRole("heading", { name: "Tabla class" }).last()).toBeVisible();
    await expect(page.getByText("This has happened")).toHaveCount(0);
    // The invitation is read by the server's own key, which the nightly gives the app.
    if (process.env.E2E_SERVER_SERVICE_KEY !== "1") return;
    await page.goto(`/e/${token}`);
    await expect(page).toHaveTitle(/Tabla class/);
    await expect(page.getByLabel(/name/i).first()).toBeVisible();
    await expect(page.getByText("already happened")).toHaveCount(0);
  });
});
