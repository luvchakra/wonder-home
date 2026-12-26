import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type BrowserContext, type Page } from "@playwright/test";

import { test } from "./own-address";
import { SIGN_IN_TIMEOUT } from "./sign-in-timeout";
import { open, streamed } from "./streaming";

/**
 * What the 2026-12-23 speed work must not have cost: bounded reads that leave
 * nothing out, lists drawn in two steps, writes moved after the response and
 * the plan read with the membership (docs/progress/2026-12-23-performance-everywhere.md).
 * Each test holds the other side too: what must not be shown, changed or allowed.
 *
 * Needs a real Supabase project (E2E_SUPABASE_*), like screens.spec.ts. A second
 * household stands beside the first in every test; none of it may ever be seen.
 */
const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
/** Every E2E account uses this domain, so scripts/e2e-cleanup.mjs can find what a killed run left. */
const E2E_EMAIL_DOMAIN = "e2e.wonderhome-test.internal";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const ITEMS = 70;
const itemName = (index: number) => `Tin ${String(index).padStart(3, "0")}`;

/** A button inside a button, or a link inside a link: the browser moves it, and React then draws the page twice. */
function nestedControls(html: string): string[] {
  const markup = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, "");
  const found: string[] = [];
  let depth = 0;
  for (const tag of markup.matchAll(/<(\/?)(button|a)(?=[\s>])[^>]*>/gi)) {
    if (tag[1]) depth = Math.max(0, depth - 1);
    else if (++depth > 1) found.push(tag[0].slice(0, 160));
  }
  return found;
}

test.describe("the speed work cost nothing", () => {
  test.skip(!url || !anonKey || !serviceKey, "needs a real Supabase project: E2E_SUPABASE_URL, _PUBLISHABLE_KEY, _SERVICE_ROLE_KEY");
  test.describe.configure({ mode: "serial" });

  let admin: SupabaseClient;
  const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;
  type Home = { userId: string; email: string; householdId: string; memberId: string };
  const made: Partial<Home>[] = [];
  let ours: Home;
  let theirs: Home;

  async function insert(table: string, rows: Record<string, unknown> | Record<string, unknown>[]): Promise<string[]> {
    const { data, error } = await admin.from(table).insert(rows).select("id");
    if (error) throw new Error(`seeding ${table}: ${error.message}`);
    return (data ?? []).map((row) => row.id as string);
  }

  async function makeHome(name: string): Promise<Home> {
    const home: Partial<Home> = { email: `speed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@${E2E_EMAIL_DOMAIN}` };
    made.push(home);
    const created = await admin.auth.admin.createUser({ email: home.email!, password, email_confirm: true, user_metadata: { display_name: name } });
    if (created.error) throw created.error;
    home.userId = created.data.user.id;
    const asUser = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const signedIn = await asUser.auth.signInWithPassword({ email: home.email!, password });
    if (signedIn.error) throw signedIn.error;
    const household = await asUser.rpc("create_household", { p_household_name: `${name} household`, p_display_name: name, p_timezone: "Asia/Kolkata" }).select().single();
    if (household.error) throw household.error;
    home.householdId = (household.data as { household_id: string }).household_id;
    const member = await admin.from("household_members").select("id").eq("household_id", home.householdId).eq("profile_id", home.userId).single();
    if (member.error) throw member.error;
    home.memberId = member.data.id;
    return home as Home;
  }

  const setPlan = async (householdId: string, plan: string) => {
    const { error } = await admin.from("household_subscriptions").upsert({ household_id: householdId, plan_key: plan, status: "active" });
    if (error) throw error;
  };

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    ours = await makeHome("E2E Speed");
    theirs = await makeHome("E2E Neighbour");
  });

  test.afterAll(async () => {
    // Deleting a household cascades through every table the tests filled.
    test.setTimeout(120_000);
    for (const home of made) {
      if (home.householdId) await admin.from("households").delete().eq("id", home.householdId);
      if (home.userId) await admin.auth.admin.deleteUser(home.userId);
    }
  });

  /** The first sign-in's session, reused: sign-ins are limited per address. */
  let savedCookies: Awaited<ReturnType<BrowserContext["cookies"]>> | null = null;
  async function signIn(page: Page) {
    if (savedCookies) {
      await page.context().addCookies(savedCookies);
      return;
    }
    await page.goto("/more");
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await streamed(page);
    await page.locator('input[name="email"]').fill(ours.email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/more$/, { timeout: SIGN_IN_TIMEOUT });
    savedCookies = await page.context().cookies();
  }

  test("Bills: refused on Free, open the moment the plan allows it, refused again the moment it doesn't", async ({ page }) => {
    await signIn(page);
    await setPlan(ours.householdId, "free");
    // The neighbour's paid plan never opens ours.
    await setPlan(theirs.householdId, "pro");
    await open(page, "/bills");
    await expect(page.getByText("Bills are not part of this plan")).toBeVisible();

    await setPlan(ours.householdId, "pro");
    await open(page, "/bills");
    await expect(page.getByText("Bills are not part of this plan")).toHaveCount(0);

    await setPlan(ours.householdId, "free");
    await open(page, "/bills");
    await expect(page.getByText("Bills are not part of this plan")).toBeVisible();
    await setPlan(ours.householdId, "max");
  });

  test("Bills: Mark paid opens its own sheet, not the row, and leaving it pays nothing", async ({ page }) => {
    const due = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    const bill = { kind: "utility", amount_minor: 120000, currency: "INR", due_on: due, status: "received", source: "member_stated" };
    const [billId] = await insert("obligations", { ...bill, household_id: ours.householdId, name: "Lift maintenance", responsible_member_id: ours.memberId });
    const [foreign] = await insert("obligations", { ...bill, household_id: theirs.householdId, name: "Neighbour rent", responsible_member_id: theirs.memberId });
    const status = async (id: string) => (await admin.from("obligations").select("status").eq("id", id).single()).data?.status;

    await signIn(page);
    await open(page, "/bills");
    await expect(page.getByText("Neighbour rent")).toHaveCount(0);
    const row = page.locator("li").filter({ hasText: "Lift maintenance" }).filter({ has: page.getByRole("button", { name: "Mark paid" }) }).first();
    const toggle = row.getByRole("button", { name: /Lift maintenance/ }).first();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await row.getByRole("button", { name: "Mark paid" }).click();
    const sheet = page.getByRole("dialog", { name: "Mark paid" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(await status(billId!)).toBe("received");
    // The row's own button still opens the row, and nothing else.
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Another household's bill, by its address: nothing of it is shown.
    await open(page, `/bills/${foreign}`);
    await expect(page.getByText("Neighbour rent")).toHaveCount(0);
    expect(await status(foreign!)).toBe("received");
  });

  test("Groceries: a long list is whole, searchable, and keeps the reader's place", async ({ page }) => {
    test.setTimeout(90_000);
    const item = { category: "grocery", unit: "unit" };
    await insert("consumables", Array.from({ length: ITEMS }, (_, index) => ({ ...item, household_id: ours.householdId, name: itemName(index) })));
    await insert("consumables", { ...item, household_id: ours.householdId, name: "Retired tin", active: false });
    const [foreign] = await insert("consumables", { ...item, household_id: theirs.householdId, name: "Neighbour tin" });

    await signIn(page);
    await open(page, "/groceries");
    // Every row arrives, not only the first screenful, once each and in order.
    const names = page.getByText(/^Tin \d{3}$/);
    await expect(names).toHaveCount(ITEMS);
    expect(await names.allTextContents()).toEqual(Array.from({ length: ITEMS }, (_, index) => itemName(index)));
    await expect(page.getByText("Retired tin")).toHaveCount(0);
    await expect(page.getByText("Neighbour tin")).toHaveCount(0);

    // Search reaches a row far past the first screenful, says so when nothing matches, and gives everything back.
    const search = page.locator("#grocery-search");
    await search.fill("tin 068");
    await expect(names).toHaveText(["Tin 068"]);
    await search.fill("no such <b>thing</b> %_");
    await expect(page.getByText("Nothing matches “no such <b>thing</b> %_”.")).toBeVisible();
    await expect(names).toHaveCount(0);
    await search.fill("");
    await expect(names).toHaveCount(ITEMS);

    // Into a row halfway down and back again lands where the reader was, with every row there.
    // (A reload has never kept the place: the page streams in after the browser looks for it.)
    const target = page.getByText("Tin 050", { exact: true });
    await target.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await expect(target).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
    await page.locator("li").filter({ has: target }).getByRole("link").first().click();
    await expect(page).toHaveURL(/\/groceries\/[0-9a-f-]{36}/);
    await page.goBack();
    await expect(page).toHaveURL(/\/groceries$/);
    await expect(names).toHaveCount(ITEMS);
    await expect(target).toBeInViewport();

    // Another household's item, and one that does not exist, by address.
    for (const id of [foreign!, "00000000-0000-4000-8000-000000000000", "not-an-id"]) {
      await page.goto(`/groceries/${id}`);
      await streamed(page);
      await expect(page.getByText("Neighbour tin")).toHaveCount(0);
      await expect(page.getByText("Something went wrong")).toHaveCount(0);
    }
  });

  test("Notifications: looking marks what is due and one's own as seen, and nothing else", async ({ page }) => {
    const note = (home: Home, title: string, more: Record<string, unknown> = {}) => ({
      household_id: home.householdId, recipient_member_id: home.memberId, type: "action", priority: "normal", thread_key: `e2e:${title}`, title, body: `${title}, please.`, status: "delivered", scheduled_for: ago(0.01), ...more,
    });
    const [other] = await insert("household_members", { household_id: ours.householdId, display_name: "E2E Partner", member_type: "adult", status: "active" });
    const [due, later, partners, neighbours, done] = [
      ...(await insert("notifications", note(ours, "Water the plants"))),
      ...(await insert("notifications", note(ours, "Pack the bags", { status: "generated", scheduled_for: new Date(Date.now() + 5 * 3_600_000).toISOString() }))),
      ...(await insert("notifications", note(ours, "Partner only", { recipient_member_id: other }))),
      ...(await insert("notifications", note(theirs, "Neighbour only"))),
      ...(await insert("notifications", note(ours, "Already done", { status: "acted", acted_at: ago(1) }))),
    ];
    const status = async (id: string | undefined) => (await admin.from("notifications").select("status").eq("id", id!).single()).data?.status;

    await signIn(page);
    // A screen that only shows the bell marks nothing.
    await open(page, "/more");
    expect(await status(due)).toBe("delivered");

    await open(page, "/notifications");
    await expect(page.getByText("Water the plants").first()).toBeVisible();
    await expect(page.getByText("Partner only")).toHaveCount(0);
    await expect(page.getByText("Neighbour only")).toHaveCount(0);
    // The write runs after the page has gone out; it must still happen.
    await expect.poll(() => status(due), { timeout: 15_000 }).toBe("seen");
    expect(await status(later)).toBe("generated");
    expect(await status(partners)).toBe("delivered");
    expect(await status(neighbours)).toBe("delivered");
    expect(await status(done)).toBe("acted");
    // Seen is not done: it is still there on the next look.
    await open(page, "/notifications");
    await expect(page.getByText("Water the plants").first()).toBeVisible();
  });

  test("HomeSend: Added recently goes by when something was added, whatever the age of the item", async ({ page }) => {
    const sent = (home: Home, title: string, created: number, updated: number, more: Record<string, unknown> = {}) => ({
      household_id: home.householdId, created_by_member_id: home.memberId, source: "pasted_text", content_type: "text/plain", raw_text: title, status: "routed", classified_kind: "grocery_item", extracted: { title }, created_at: ago(created), updated_at: ago(updated), ...more,
    });
    const [oldItem, stale, , foreign] = [
      ...(await insert("home_send_items", sent(ours, "Old note, new rice", 40, 40))),
      ...(await insert("home_send_items", sent(ours, "Long gone sugar", 40, 40))),
      ...(await insert("home_send_items", sent(ours, "Fresh coriander", 1, 1))),
      ...(await insert("home_send_items", sent(theirs, "Neighbour saffron", 1, 1))),
    ];
    const change = (home: Home, intake: string | undefined, days: number) => ({ household_id: home.householdId, intake_id: intake, domain: "grocery_item", entity_id: crypto.randomUUID(), created_by_member_id: home.memberId, created_at: ago(days) });
    await insert("homesend_changes", change(ours, oldItem, 1));
    await insert("homesend_changes", change(ours, stale, 39));
    await insert("homesend_changes", change(theirs, foreign, 1));

    await signIn(page);
    await open(page, "/home-send");
    // Two of ours: the heading counts what its fold holds.
    const heading = page.getByRole("heading", { name: /Added recently/ });
    await expect(heading).toHaveText(/2/);
    await heading.click();
    await expect(page.getByText("Fresh coriander").first()).toBeVisible();
    await expect(page.getByText("Old note, new rice").first()).toBeVisible();
    await expect(page.getByText("Long gone sugar")).toHaveCount(0);
    await expect(page.getByText("Neighbour saffron")).toHaveCount(0);
  });

  test("School: work still open stays listed however old it is; finished and other children's work does not", async ({ page }) => {
    const child = (home: Home, name: string) => insert("household_members", { household_id: home.householdId, display_name: name, member_type: "child", status: "active" });
    const [kid] = await child(ours, "E2E Kid");
    const [foreignKid] = await child(theirs, "E2E Other Kid");
    const work = (home: Home, who: string | undefined, title: string, more: Record<string, unknown> = {}) => ({ household_id: home.householdId, child_member_id: who, kind: "homework", title, status: "pending", due_at: ago(400), created_at: ago(410), updated_at: ago(410), ...more });
    await insert("school_items", work(ours, kid, "Old open worksheet"));
    await insert("school_items", work(ours, kid, "Tomorrow's essay", { due_at: ago(-1), updated_at: ago(0) }));
    await insert("school_items", work(ours, kid, "Finished long ago", { status: "done", completed_at: ago(400), completion_source: "member_confirmed" }));
    await insert("school_items", work(ours, kid, "Finished yesterday", { status: "done", completed_at: ago(1), completion_source: "member_confirmed", updated_at: ago(1) }));
    await insert("school_items", work(ours, kid, "Called off", { status: "cancelled" }));
    await insert("school_items", work(theirs, foreignKid, "Neighbour homework", { due_at: ago(-1) }));

    await signIn(page);
    await open(page, "/school?tab=homework");
    await expect(page.getByText("Old open worksheet").first()).toBeVisible();
    await expect(page.getByText("Tomorrow's essay").first()).toBeVisible();
    for (const hidden of ["Finished long ago", "Finished yesterday", "Called off", "Neighbour homework"]) await expect(page.getByText(hidden)).toHaveCount(0);
    // A child named in the address who belongs to another household shows nothing of theirs.
    await open(page, `/school?tab=homework&child=${foreignKid}`);
    await expect(page.getByText("Neighbour homework")).toHaveCount(0);
    await expect(page.getByText("E2E Other Kid")).toHaveCount(0);
  });

  test("no screen nests a control in a control, or fails in the browser", async ({ page }) => {
    // Now with bills, groceries, reminders, HomeSend and school work on them.
    const paths = ["/", "/calendar?view=day", "/ai", "/family", "/more", "/school", "/groceries", "/meals", "/bills", "/househelper", "/notifications", "/home-send", "/settings", "/settings/notifications", "/settings/plan"];
    test.setTimeout(paths.length * 10_000);
    await signIn(page);
    const problems: string[] = [];
    let at = "";
    page.on("pageerror", (error) => problems.push(`${at}: ${error.message.slice(0, 200)}`));
    for (const path of paths) {
      at = path;
      const response = await page.goto(path);
      await streamed(page);
      const status = response?.status() ?? 0;
      if (status >= 400) problems.push(`${path}: status ${status}`);
      if ((await page.getByText("Something went wrong").count()) > 0) problems.push(`${path}: error screen`);
      for (const nested of nestedControls((await response?.text()) ?? "")) problems.push(`${path}: nested ${nested}`);
    }
    expect(problems).toEqual([]);
  });

  /**
   * 2026-12-25: a closed row is sent as values, not as its detail already drawn,
   * and words shared by every row go once. Each row then costs a few KB.
   */
  test("Bills and Meals: a row more costs little, and opens onto everything it had", async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page);
    await setPlan(ours.householdId, "max");
    const weight = async (path: string) => {
      const answer = await page.request.get(path);
      expect(answer.status()).toBe(200);
      const html = await answer.text();
      expect(nestedControls(html)).toEqual([]);
      for (const secret of ["Neighbour gas", "Neighbour stew", theirs.householdId]) expect(html).not.toContain(secret);
      return Buffer.byteLength(html);
    };
    const day = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
    const bill = (home: Home, name: string, days: number) => ({ household_id: home.householdId, name, kind: "utility", bill_type: "piped_gas", payee: "City Gas", amount_minor: 120000, currency: "INR", due_on: day(days), recurrence: "monthly", responsible_member_id: home.memberId, status: "received", source: "member_stated" });
    // The six months before this one, oldest first; the newest came to ₹900.05.
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, index) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6 + index, 5)).toISOString().slice(0, 7));
    const pay = (home: Home, id: string) => months.map((month, index) => ({ household_id: home.householdId, obligation_id: id, period_label: month, amount_minor: 90000 + index, currency: "INR", paid_on: `${month}-05` }));

    // Bills. A name that looks like a placeholder must come out as it was written.
    const odd = "Gas $& {month} {name}";
    const [oddId] = await insert("obligations", bill(ours, odd, 3));
    const [foreign] = await insert("obligations", bill(theirs, "Neighbour gas", 3));
    await insert("obligation_history", [...pay(ours, oddId!), ...pay(theirs, foreign!)]);
    const lightBills = await weight("/bills");
    const more = await insert("obligations", Array.from({ length: 12 }, (_, index) => bill(ours, `Gas flat ${index}`, 4 + index)));
    await insert("obligation_history", more.flatMap((id) => pay(ours, id)));
    expect((await weight("/bills")) - lightBills).toBeLessThan(12 * 12_000);

    await open(page, "/bills");
    const row = page.locator("li").filter({ hasText: odd }).filter({ has: page.getByRole("button", { name: "Mark paid" }) }).first();
    await expect(row.getByText("Recorded periods")).toHaveCount(0);
    await row.getByRole("button", { name: odd }).first().click();
    await expect(row.locator("li").filter({ has: page.getByText(months[5]!, { exact: true }) })).toContainText("₹900.05");
    await expect(row.getByRole("link", { name: "Full record" })).toHaveAttribute("href", `/bills/${oddId}`);
    await row.getByRole("button", { name: `Edit ${odd}` }).click();
    const edit = page.getByRole("dialog", { name: `Edit ${odd}` });
    await expect(edit.locator('input[name="name"]')).toHaveValue(odd);
    await page.keyboard.press("Escape");
    await expect(edit).toHaveCount(0);
    // Every bill's own chart is there once the page is up, not only the total's.
    await expect(page.getByRole("figure").filter({ hasText: "Gas flat 3" })).toHaveCount(1);

    // Meals.
    const recipe = (home: Home, name: string, method: string) => ({ household_id: home.householdId, name, serves: 4, active_minutes: 10, total_minutes: 30, method, calories_per_serving: 300 });
    const recipes = await insert("recipes", [recipe(ours, "Kadhi", "Whisk the curd.\nSimmer it."), ...Array.from({ length: 11 }, (_, index) => recipe(ours, `Dal ${index}`, `Boil dal ${index}.\nTemper it.`))]);
    const [stew] = await insert("recipes", recipe(theirs, "Neighbour stew", "Secret step."));
    // Next week, Monday to Sunday: one meal to a slot.
    const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T12:00:00Z`);
    const week = Array.from({ length: 7 }, (_, index) => new Date(today.getTime() + (7 - ((today.getUTCDay() + 6) % 7) + index) * DAY).toISOString().slice(0, 10));
    const plan = `/meals?week=${week[0]}`;
    const meal = (home: Home, recipeId: string, name: string, slot: string, on: string) => ({ household_id: home.householdId, recipe_id: recipeId, name, slot, on_date: on, ready_by: `${on}T14:30:00Z`, cook_member_id: home.memberId, status: "planned", servings: 4 });
    const [kadhi] = await insert("meals", meal(ours, recipes[0]!, "Kadhi", "dinner", week[0]!));
    const [theirMeal] = await insert("meals", meal(theirs, stew!, "Neighbour stew", "dinner", week[0]!));
    const needs = (home: Home, mealId: string) => ["Curd", "Besan", "Ginger"].map((name) => ({ household_id: home.householdId, meal_id: mealId, name, quantity: 1, unit: "unit", status: "needed" }));
    await insert("meal_ingredient_needs", [...needs(ours, kadhi!), ...needs(theirs, theirMeal!)]);
    const lightMeals = await weight(plan);
    const snacks = await insert("meals", Array.from({ length: 10 }, (_, index) => meal(ours, recipes[index + 1]!, `Dal ${index}`, index % 2 ? "lunch" : "snack", week[index >> 1]!)));
    await insert("meal_ingredient_needs", snacks.flatMap((id) => needs(ours, id)));
    expect((await weight(plan)) - lightMeals).toBeLessThan(10 * 10_000);

    await open(page, plan);
    const card = page.locator("li").filter({ has: page.getByRole("button", { name: /^Kadhi/ }) }).first();
    await card.getByRole("button", { name: /^Kadhi/ }).click();
    await expect(card.getByText("To buy: Curd · Besan · Ginger")).toBeVisible();
    await card.getByRole("button", { name: "Ingredients" }).click();
    await expect(page.getByRole("dialog", { name: /Kadhi/ })).toContainText("Besan");
    await page.keyboard.press("Escape");

    // The share sheet writes the recipe it is on, and the last card of a long list is there.
    await weight("/meals?tab=recipes");
    await open(page, "/meals?tab=recipes");
    await expect(page.getByRole("link", { name: "Dal 10", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Dal 10/ }).filter({ has: page.locator("svg.lucide-share-2") }).click();
    const share = page.getByRole("dialog", { name: /Dal 10/ });
    await share.locator("summary").click();
    await expect(share.locator("pre")).toContainText("Boil dal 10.");
    await expect(share.locator("pre")).not.toContainText("Whisk");
  });
});
