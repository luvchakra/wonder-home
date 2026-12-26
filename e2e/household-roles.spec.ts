import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Browser, type Page } from "@playwright/test";

import { test } from "./own-address";
import { open, streamed } from "./streaming";

/**
 * Every module, as each person who lives with it: an Admin, a child and a
 * helper of one household, with a second household beside it. What each may
 * open, what must never reach them on any screen, what their own session is
 * refused by the database when no screen stands in between, and the main
 * "add" of each module with input it has to turn away.
 *
 * Needs a real Supabase project (E2E_SUPABASE_*), like screens.spec.ts.
 */
const url = process.env.E2E_SUPABASE_URL;
const anonKey = process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
/** Every E2E account uses this domain, so scripts/e2e-cleanup.mjs can find what a killed run left. */
const E2E_EMAIL_DOMAIN = "e2e.wonderhome-test.internal";

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const at = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();

const SCREENS = [
  "/", "/today", "/calendar", "/ai", "/family", "/more", "/school", "/groceries", "/meals", "/meals?tab=recipes", "/bills", "/health", "/househelper", "/notifications", "/home-send", "/places", "/chat", "/certification",
  "/household/home", "/household/responsibilities", "/help", "/feedback", "/about", "/settings", "/settings?tab=household", "/settings/ai", "/settings/connections", "/settings/language-region", "/settings/location", "/settings/notifications", "/settings/plan", "/settings/plan/billing", "/settings/privacy", "/settings/profile", "/settings/reset-home", "/settings/voice", "/platform-admin",
];
const CLOSED = "Not available to you";
/** What the app says for an address it does not know. */
const NOT_FOUND = "This page could not be found";
type Role = "admin" | "child" | "helper";
/** Screens that say so, in place of their content. */
const CLOSED_TO: Record<Role, string[]> = { admin: [], child: ["/bills", "/health", "/home-send", "/househelper", "/household/home", "/household/responsibilities"], helper: ["/bills"] };

test.describe("each person's own WonderHome", () => {
  test.skip(!url || !anonKey || !serviceKey, "needs a real Supabase project: E2E_SUPABASE_URL, _PUBLISHABLE_KEY, _SERVICE_ROLE_KEY");
  // One worker makes the household once; a failed test does not stop the rest, which stand on their own.
  test.describe.configure({ mode: "default" });

  let admin: SupabaseClient;
  const password = `E2e!${Math.random().toString(36).slice(2, 12)}`;
  type Person = { userId: string; email: string; memberId: string; db: SupabaseClient; cookies: Map<string, string> };
  const people = {} as Record<Role | "neighbour", Person>;
  const users: string[] = [];
  const homes: string[] = [];
  let ours = "";
  let theirs = "";
  const seeded: Record<string, string> = {};

  async function insert(table: string, row: Record<string, unknown>): Promise<string> {
    const { data, error } = await admin.from(table).insert(row).select("id").single();
    if (error) throw new Error(`seeding ${table}: ${error.message}`);
    return data.id as string;
  }

  async function account(name: string) {
    const email = `roles-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@${E2E_EMAIL_DOMAIN}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: name } });
    if (created.error) throw created.error;
    users.push(created.data.user.id);
    const db = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const signedIn = await db.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    // The app's own session cookies, made here: the sign-in form allows only so many tries per address, and has its own specs.
    const cookies = new Map<string, string>();
    const app = createServerClient(url!, anonKey!, { cookies: { getAll: () => [...cookies].map(([name, value]) => ({ name, value })), setAll: (set) => set.forEach(({ name, value }) => cookies.set(name, value)) } });
    const inApp = await app.auth.signInWithPassword({ email, password });
    if (inApp.error) throw inApp.error;
    return { userId: created.data.user.id, email, db, cookies };
  }

  async function owner(name: string): Promise<{ person: Person; householdId: string }> {
    const made = await account(name);
    const home = await made.db.rpc("create_household", { p_household_name: `${name} household`, p_display_name: name, p_timezone: "Asia/Kolkata" }).select().single();
    if (home.error) throw home.error;
    const householdId = (home.data as { household_id: string }).household_id;
    homes.push(householdId);
    const member = await admin.from("household_members").select("id").eq("household_id", householdId).eq("profile_id", made.userId).single();
    if (member.error) throw member.error;
    const plan = await admin.from("household_subscriptions").upsert({ household_id: householdId, plan_key: "max", status: "active" });
    if (plan.error) throw plan.error;
    return { person: { ...made, memberId: member.data.id }, householdId };
  }

  async function joins(name: string, role: "child" | "helper"): Promise<Person> {
    const made = await account(name);
    const profile = await admin.from("profiles").upsert({ id: made.userId, display_name: name });
    if (profile.error) throw profile.error;
    const memberId = await insert("household_members", { household_id: ours, profile_id: made.userId, member_type: role, display_name: name, status: "active" });
    await insert("household_roles", { household_id: ours, member_id: memberId, role });
    return { ...made, memberId };
  }

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const us = await owner("Asha E2E");
    const them = await owner("Neighbour E2E");
    ours = us.householdId;
    theirs = them.householdId;
    people.admin = us.person;
    people.neighbour = them.person;
    people.child = await joins("Kabir E2E", "child");
    people.helper = await joins("Meena E2E", "helper");

    const bill = { kind: "utility", amount_minor: 987_600, currency: "INR", due_on: day(3), status: "received", source: "member_stated" };
    seeded.bill = await insert("obligations", { ...bill, household_id: ours, name: "Zebra loan", responsible_member_id: people.admin.memberId });
    seeded.theirBill = await insert("obligations", { ...bill, household_id: theirs, name: "Quagga loan", responsible_member_id: people.neighbour.memberId });
    const visit = { appointment_type: "doctor", status: "confirmed", privacy_scope: "private", starts_at: at(2), provider: "Dr Zebra Private" };
    seeded.visit = await insert("health_appointments", { ...visit, household_id: ours, member_id: people.admin.memberId, created_by_member_id: people.admin.memberId });
    seeded.theirItem = await insert("consumables", { household_id: theirs, name: "Quagga oats", category: "grocery", unit: "unit" });
    seeded.item = await insert("consumables", { household_id: ours, name: "Basmati rice", category: "grocery", unit: "unit" });
    const event = { kind: "family_time", starts_at: at(1), ends_at: new Date(Date.now() + DAY + 3_600_000).toISOString(), status: "planned" };
    seeded.event = await insert("family_events", { ...event, household_id: ours, title: "Picnic by the lake" });
    seeded.privateEvent = await insert("family_events", { ...event, household_id: ours, title: "Zebra surprise", visibility: "private", owner_member_id: people.admin.memberId });
    seeded.theirEvent = await insert("family_events", { ...event, household_id: theirs, title: "Quagga party" });
  });

  test.afterAll(async () => {
    // Deleting a household cascades through every table the tests filled.
    test.setTimeout(120_000);
    for (const id of homes) await admin.from("households").delete().eq("id", id);
    for (const id of users) await admin.auth.admin.deleteUser(id);
  });

  /** A page of this person's own, signed in. */
  async function as(browser: Browser, role: Role): Promise<Page> {
    const page = await (await browser.newContext()).newPage();
    const { baseURL } = test.info().project.use;
    await page.context().addCookies([...people[role].cookies].map(([name, value]) => ({ name, value, url: baseURL! })));
    return page;
  }

  /** Opens an address that may not exist: a page not found part-way through streaming never settles as `streamed` expects. */
  async function visit(page: Page, path: string): Promise<{ status: number; sent: string }> {
    const response = await page.goto(path);
    if (!(await page.getByText(NOT_FOUND).count())) await Promise.race([streamed(page), page.getByText(NOT_FOUND).waitFor()]);
    // Signed out, every screen is the sign-in page, and a test about what is not shown would pass on it.
    expect(new URL(page.url()).pathname, path).not.toBe("/sign-in");
    // The whole answer, not only what is drawn: data sent to a browser has been shown.
    const drawn = () => page.content();
    const shown = await drawn().catch(async () => (await page.waitForLoadState(), drawn()));
    return { status: response?.status() ?? 599, sent: `${(await response?.text().catch(() => "")) ?? ""}${shown}` };
  }

  for (const role of ["admin", "child", "helper"] as const) {
    test(`every screen, as ${role === "admin" ? "an Admin" : `a ${role}`}: opens or says it is closed, and shows nobody else's things`, async ({ browser }) => {
      test.setTimeout(SCREENS.length * 8_000);
      const page = await as(browser, role);
      const problems: string[] = [];
      let path = "";
      page.context().on("weberror", (thrown) => problems.push(`${path}: ${thrown.error().message.slice(0, 200)}`));
      for (path of SCREENS) {
        // Each in its own tab: a screen still sending its reader on (a child's /today goes to /) would cut the next one off.
        const tab = await page.context().newPage();
        const { status, sent } = await visit(tab, path);
        await tab.close();
        if (status >= 500) problems.push(`${path}: status ${status}`);
        if (sent.includes("Something went wrong")) problems.push(`${path}: error screen`);
        const closed = sent.includes(CLOSED);
        if (closed !== CLOSED_TO[role].includes(path)) problems.push(`${path}: ${closed ? "closed" : "open"}`);
        if (/quagga/i.test(sent)) problems.push(`${path}: another household's`);
        if (role !== "admin" && /zebra|987600|9,876/i.test(sent)) problems.push(`${path}: an adult's own bill, visit or event`);
      }
      expect(problems).toEqual([]);
      await page.context().close();
    });
  }

  test("things by their address: another household's, one that is not there, and nonsense", async ({ browser }) => {
    test.setTimeout(120_000);
    const none = "00000000-0000-4000-8000-000000000000";
    const page = await as(browser, "admin");
    for (const path of [`/bills/${seeded.theirBill}`, `/groceries/${seeded.theirItem}`, `/calendar/events/${seeded.theirEvent}`, `/chat/with/${people.neighbour.memberId}`]) {
      for (const address of [path, path.replace(/[^/]+$/, none), path.replace(/[^/]+$/, "..%2f'%22%3Cscript%3E")]) {
        const { status, sent } = await visit(page, address);
        expect(status, address).toBeLessThan(500);
        expect(sent, address).not.toMatch(/quagga/i);
        expect(sent, address).not.toContain("Something went wrong");
      }
    }
    // Our own bill and an adult's own event, by address, for those who may not.
    for (const role of ["child", "helper"] as const) {
      const theirPage = await as(browser, role);
      for (const path of [`/bills/${seeded.bill}`, `/calendar/events/${seeded.privateEvent}`]) {
        expect((await visit(theirPage, path)).sent, `${role} ${path}`).not.toMatch(/zebra|987600|9,876/i);
      }
      await theirPage.context().close();
    }
    await page.context().close();
  });

  test("settings a child or a helper must not change offer them nothing to press", async ({ browser }) => {
    test.setTimeout(90_000);
    for (const role of ["child", "helper"] as const) {
      const page = await as(browser, role);
      for (const path of ["/settings?tab=household", "/settings/ai", "/settings/plan", "/settings/reset-home"]) {
        await visit(page, path);
        await expect(page.locator("main").getByRole("button", { name: /save|upgrade|choose|reset|delete|switch/i }), `${role} ${path}`).toHaveCount(0);
      }
      await open(page, "/family");
      for (const name of ["Create invitation", "Add child", "Add helper"]) await expect(page.getByRole("button", { name, exact: true }), `${role}: ${name}`).toHaveCount(0);
      await page.context().close();
    }
  });

  test("with no screen in between, the database refuses what is not theirs", async () => {
    test.setTimeout(90_000);
    const problems: string[] = [];
    const unchanged = async (what: string, table: string, id: string, columns: string, change: () => PromiseLike<unknown>) => {
      const read = async () => JSON.stringify((await admin.from(table).select(columns).eq(table === "household_subscriptions" ? "household_id" : "id", id).maybeSingle()).data);
      const before = await read();
      await change();
      if (before === "null" || (await read()) !== before) problems.push(`${what} changed ${table}`);
    };
    for (const role of ["child", "helper", "neighbour"] as const) {
      const { db, memberId } = people[role];
      for (const [table, id] of [["obligations", seeded.bill], ["health_appointments", seeded.visit], ["family_events", seeded.privateEvent]] as const) {
        const { data } = await db.from(table).select("id").eq("id", id!);
        if ((data ?? []).length > 0) problems.push(`${role} read ${table}`);
      }
      await unchanged(role, "obligations", seeded.bill!, "status, amount_minor", () => db.from("obligations").update({ status: "paid", amount_minor: 1 }).eq("id", seeded.bill!));
      await unchanged(role, "obligations", seeded.bill!, "status", () => db.from("obligations").delete().eq("id", seeded.bill!));
      await unchanged(role, "household_subscriptions", ours, "plan_key, status", () => db.from("household_subscriptions").update({ plan_key: "free" }).eq("household_id", ours));
      await unchanged(role, "households", ours, "id, name", () => db.from("households").update({ name: "Taken over" }).eq("id", ours));
      await unchanged(role, "households", ours, "id", () => db.from("households").delete().eq("id", ours));
      await unchanged(role, "household_members", people.admin.memberId, "status, member_type", () => db.from("household_members").update({ status: "removed" }).eq("id", people.admin.memberId));
      // Making oneself an Admin, and letting oneself in.
      await db.from("household_roles").insert({ household_id: ours, member_id: memberId, role: "administrator" });
      await db.from("household_roles").update({ role: "administrator" }).eq("member_id", memberId);
      if (role === "neighbour") await db.from("household_members").insert({ household_id: ours, profile_id: people.neighbour.userId, member_type: "adult", display_name: "Let in", status: "active" });
      const reset = await db.rpc("reset_household", { p_household_id: ours, p_owner_profile_id: people.admin.userId, p_confirm_name: "Asha E2E household" });
      if (!reset.error) problems.push(`${role} reset the household`);
    }
    const roles = await admin.from("household_roles").select("member_id, role").eq("household_id", ours);
    expect(Object.fromEntries((roles.data ?? []).map((row) => [row.member_id, row.role]))).toEqual({ [people.admin.memberId]: "head", [people.child.memberId]: "child", [people.helper.memberId]: "helper" });
    const members = await admin.from("household_members").select("id", { count: "exact", head: true }).eq("household_id", ours);
    expect(members.count).toBe(3);
    expect(problems).toEqual([]);
  });

  /** One "add" per module: what turns it away, then what it takes. `bad` replaces fields of `good`. */
  type Journey = { module: string; path: string; button: string; submit: string; table: string; column: string; name: string; field: string; good?: Record<string, string>; bad: Record<string, string>[] };
  const JOURNEYS: Journey[] = [
    { module: "Calendar", path: "/calendar", button: "Add event", submit: "Add to calendar", table: "family_events", column: "title", name: "Puppet show", field: "title", good: { startsAt: `${day(4)}T10:00`, endsAt: `${day(4)}T11:00` }, bad: [{ title: "   " }, { endsAt: `${day(3)}T11:00` }, { title: "x".repeat(5_000) }] },
    { module: "Bills", path: "/bills", button: "Add a bill", submit: "Add bill", table: "obligations", column: "name", name: "Broadband Tulip", field: "name", good: { amount: "499.50", dueOn: day(6) }, bad: [{ name: "   " }, { amount: "-5" }, { amount: "1e99" }, { name: "x".repeat(5_000) }] },
    { module: "Home & Upkeep", path: "/household/home", button: "Add an asset", submit: "Add asset", table: "home_assets", column: "name", name: "Terrace pump", field: "name", bad: [{ name: "   " }, { serviceIntervalDays: "-3" }, { serviceIntervalDays: "1.5" }, { name: "x".repeat(5_000) }] },
    { module: "Service requests", path: "/household/home", button: "Raise a request", submit: "Raise request", table: "service_requests", column: "subject", name: "Leaking tap upstairs", field: "subject", bad: [{ subject: "   " }, { subject: "x".repeat(5_000) }] },
    { module: "School", path: "/school", button: "Add homework", submit: "Add", table: "school_items", column: "title", name: "Volcano model", field: "title", good: { dueAt: day(5) }, bad: [{ title: "   " }, { estimatedMinutes: "-10" }, { title: "x".repeat(5_000) }] },
    { module: "HomeBrain", path: "/certification", button: "Tell WonderHome something", submit: "Add", table: "certification_items", column: "claim", name: "We take our shoes off at the door", field: "claim", bad: [{ claim: "   " }, { claim: "x".repeat(20_000) }] },
  ];

  for (const journey of JOURNEYS) {
    test(`${journey.module}: turns away what makes no sense, then adds the real thing once`, async ({ browser }) => {
      test.setTimeout(90_000);
      const page = await as(browser, "admin");
      const count = async () => (await admin.from(journey.table).select("id", { count: "exact", head: true }).eq("household_id", ours)).count;
      const before = await count();
      const submit = async (values: Record<string, string>) => {
        await open(page, journey.path);
        await page.getByRole("button", { name: journey.button, exact: true }).first().click();
        const sheet = page.getByRole("dialog");
        await expect(sheet).toBeVisible();
        for (const [name, value] of Object.entries(values)) {
          // As something other than a well-behaved browser would send it: no input type, limit or required field in the way.
          await sheet.locator(`[name="${name}"]`).evaluate((node, text) => {
            const input = node as HTMLInputElement;
            if (input.tagName === "INPUT") input.type = "text";
            input.removeAttribute("maxlength");
            input.form!.noValidate = true;
            const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, text);
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }, value);
        }
        const answered = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(journey.path));
        await sheet.getByRole("button", { name: journey.submit, exact: true }).click();
        expect((await answered).status()).toBeLessThan(500);
        return sheet;
      };
      const good = { [journey.field]: journey.name, ...journey.good };
      for (const bad of journey.bad) {
        const sheet = await submit({ ...good, ...bad });
        const what = JSON.stringify(bad).slice(0, 60);
        await expect(sheet.getByRole("alert").first(), what).toBeVisible();
        await expect(page.getByText("Something went wrong"), what).toHaveCount(0);
        expect(await count(), what).toBe(before);
      }
      await submit(good);
      await expect.poll(count, { timeout: 15_000 }).toBe((before ?? 0) + 1);
      const saved = await admin.from(journey.table).select(journey.column).eq("household_id", ours).eq(journey.column, journey.name);
      expect(saved.data).toHaveLength(1);
      await page.context().close();
    });
  }
});
