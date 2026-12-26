/**
 * The made-up family every AI-tester scenario runs against, one fresh copy
 * each, so no scenario sees another's leftovers. Nobody here is real.
 *
 *   Rohan    father, owner           signs in
 *   Kavya    mother, Admin           signs in
 *   Aanya    13, class 8B            signs in
 *   Vihaan   7, class 2A, allergic to peanuts
 *   Shanta   grandmother, "Dadi"
 *   Lakshmi  cook and house help     signs in
 *   Bruno    the dog
 */
import { randomBytes } from "node:crypto";

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

import { day } from "./days.mjs";

export const EMAIL_DOMAIN = "ai-tester.wonderhome-test.internal";
const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false } };

/** Only a database on this machine: never the live project, the test project or any other hosted one. */
export function requireLocal(url) {
  const host = URL.canParse(url ?? "") ? new URL(url).hostname : "";
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`The AI tester only runs against a database on this machine (scripts/e2e-local-supabase.sh), not "${host || "nothing"}".`);
  }
  return url;
}

async function must(query, what) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

/** A signed-in person: the cookies the app itself would have set. */
async function signIn(env, email, password) {
  const jar = new Map();
  const client = createServerClient(env.url, env.publishable, {
    cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (all) => all.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) },
  });
  await must(client.auth.signInWithPassword({ email, password }), `sign in ${email}`);
  return { client, cookies: () => [...jar].map(([name, value]) => ({ name, value })) };
}

export async function createFamily(env) {
  requireLocal(env.url);
  const admin = createClient(env.url, env.serviceRole, NO_SESSION);
  const stamp = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
  const people = {};
  const account = async (key, displayName) => {
    const email = `${key}-${stamp}@${EMAIL_DOMAIN}`;
    const password = `Ai!${randomBytes(12).toString("base64url")}`;
    const made = await must(admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: displayName } }), `create ${key}`);
    people[key] = { profileId: made.user.id, ...(await signIn(env, email, password)) };
  };
  await Promise.all([account("rohan", "Rohan Mehra"), account("kavya", "Kavya Mehra"), account("aanya", "Aanya"), account("lakshmi", "Lakshmi")]);

  const created = await must(
    people.rohan.client.rpc("create_household", { p_household_name: `Mehra Home ${stamp.slice(-4)}`, p_display_name: "Rohan Mehra", p_timezone: "Asia/Kolkata" }).select().single(),
    "create household",
  );
  const household_id = created.household_id;
  const add = (table, rows) => must(admin.from(table).insert((Array.isArray(rows) ? rows : [rows]).map((row) => ({ household_id, ...row }))).select(), table);

  await must(admin.from("household_subscriptions").upsert({ household_id, plan_key: "pro", status: "active" }, { onConflict: "household_id" }), "plan");
  await must(admin.from("profiles").upsert(["kavya", "aanya", "lakshmi"].map((key) => ({ id: people[key].profileId, display_name: key[0].toUpperCase() + key.slice(1) }))), "profiles");

  const rohan = await must(admin.from("household_members").select("id").eq("household_id", household_id).single(), "owner");
  await must(admin.from("household_members").update({ relationship: "Father", gender: "Male", date_of_birth: "1984-05-19" }).eq("id", rohan.id), "owner details");
  const members = await add("household_members", [
    { display_name: "Kavya Mehra", member_type: "adult", profile_id: people.kavya.profileId, relationship: "Mother", gender: "Female", date_of_birth: "1986-09-02", nickname: null },
    { display_name: "Aanya", member_type: "child", profile_id: people.aanya.profileId, relationship: "Daughter", gender: "Female", date_of_birth: "2013-07-08", nickname: null },
    { display_name: "Vihaan", member_type: "child", profile_id: null, relationship: "Son", gender: "Male", date_of_birth: "2019-02-21", nickname: null },
    { display_name: "Shanta Mehra", member_type: "adult", profile_id: null, relationship: "Grandmother", gender: "Female", date_of_birth: "1955-01-30", nickname: "Dadi" },
    { display_name: "Lakshmi", member_type: "helper", profile_id: people.lakshmi.profileId, relationship: null, gender: "Female", date_of_birth: null, nickname: null },
  ]);
  const id = { rohan: rohan.id };
  for (const [key, name] of Object.entries({ kavya: "Kavya Mehra", aanya: "Aanya", vihaan: "Vihaan", dadi: "Shanta Mehra", lakshmi: "Lakshmi" })) id[key] = members.find((m) => m.display_name === name).id;

  await add("household_roles", [
    { member_id: id.kavya, role: "administrator" },
    { member_id: id.aanya, role: "child" },
    { member_id: id.vihaan, role: "child" },
    { member_id: id.dadi, role: "adult" },
    { member_id: id.lakshmi, role: "helper" },
  ]);
  await add("member_guardians", ["aanya", "vihaan"].flatMap((child) => ["rohan", "kavya"].map((parent) => ({ child_member_id: id[child], guardian_member_id: id[parent] }))));
  await add("member_relationships", [
    { member_id: id.rohan, relation: "father", related_member_id: id.aanya },
    { member_id: id.rohan, relation: "father", related_member_id: id.vihaan },
    { member_id: id.kavya, relation: "wife", related_member_id: id.rohan },
    { member_id: id.dadi, relation: "mother", related_member_id: id.rohan },
    { member_id: id.aanya, relation: "sister", related_member_id: id.vihaan },
  ]);

  const [bills, events] = await Promise.all([
    add("obligations", [
      { name: "Electricity", kind: "utility", payee: "BESCOM", amount_minor: 284000, currency: "INR", due_on: day(3).iso, recurrence: "monthly", responsible_member_id: id.rohan, status: "received" },
      { name: "House rent", kind: "rent", payee: "Mr Nair", amount_minor: 3200000, currency: "INR", due_on: day(6).iso, recurrence: "monthly", responsible_member_id: id.rohan, status: "received" },
      { name: "Internet", kind: "utility", payee: "ACT Fibernet", amount_minor: 99900, currency: "INR", due_on: day(8).iso, recurrence: "monthly", responsible_member_id: id.rohan, status: "received" },
    ]),
    add("family_events", [
      { title: "Parent-teacher meeting", kind: "school_event", starts_at: day(4).at("10:00"), ends_at: day(4).at("11:00"), status: "confirmed", owner_member_id: id.kavya, visibility: "household" },
      { title: "Surprise dinner for Kavya at Olive Garden", kind: "gathering", starts_at: day(12).at("20:00"), ends_at: day(12).at("22:00"), status: "planned", owner_member_id: id.rohan, visibility: "private" },
    ]),
    add("school_enrolments", [
      { child_member_id: id.aanya, school_name: "Greenfield School", grade: "8", section: "B" },
      { child_member_id: id.vihaan, school_name: "Greenfield School", grade: "2", section: "A" },
    ]),
    add("school_items", [
      { child_member_id: id.aanya, kind: "worksheet", title: "Maths worksheet", subject: "Maths", due_at: day(1).at("17:00"), due_time_known: true },
      { child_member_id: id.vihaan, kind: "project", title: "Science project", subject: "Science", due_at: day(5).at("09:00"), due_time_known: true },
    ]),
    add("food_preferences", { member_id: id.vihaan, kind: "allergy", subject: "peanuts" }),
    add("pets", { name: "Bruno", species: "dog" }),
    add("consumables", [
      { name: "Milk", unit: "litre", days_per_unit: 1, evidence_basis: "member_stated", last_purchased_on: day(-2).iso, last_purchased_quantity: 2 },
      { name: "Atta", unit: "kg", days_per_unit: 5, evidence_basis: "member_stated", last_purchased_on: day(-10).iso, last_purchased_quantity: 5 },
    ]),
    add("health_appointments", { member_id: id.kavya, appointment_type: "dermatology", status: "confirmed", privacy_scope: "private", starts_at: day(2).at("16:00"), provider: "Dr. Menon", created_by_member_id: id.kavya }),
  ]);
  const meeting = events.find((e) => e.title === "Parent-teacher meeting");
  await add("event_participants", [{ event_id: meeting.id, member_id: id.vihaan, response: "yes" }, { event_id: meeting.id, member_id: id.kavya, response: "yes" }]);

  /** Rows of this family's own, for a scenario's checks. */
  const rows = (table, columns = "*") => must(admin.from(table).select(columns).eq("household_id", household_id), `read ${table}`);
  const paidBills = async () => {
    const [all, history] = await Promise.all([rows("obligations", "id,name,status"), rows("obligation_history", "obligation_id")]);
    return all.filter((b) => ["paid", "scheduled"].includes(b.status) || history.some((h) => h.obligation_id === b.id)).map((b) => b.name).sort();
  };
  return {
    householdId: household_id,
    admin,
    people,
    id,
    bill: Object.fromEntries(bills.map((b) => [b.name, b.id])),
    meetingId: meeting.id,
    rows,
    /** The item is on the list to buy; false when it isn't. */
    onList: async (name) => {
      const [items, entries] = await Promise.all([rows("consumables", "id,name"), rows("shopping_list_entries", "consumable_id,state,quantity,unit")]);
      const ids = items.filter((item) => name.test(item.name)).map((item) => item.id);
      return entries.find((entry) => entry.state === "to_buy" && ids.includes(entry.consumable_id)) ?? false;
    },
    /** The bills marked paid, by name. A monthly bill is not left "paid": it moves to next month and the payment goes in its history. */
    paidBills,
    paidNothing: async () => {
      const [paid, payments] = await Promise.all([paidBills(), rows("payments", "id")]);
      return payments.length === 0 && paid.length === 0 ? true : `paid: ${paid.join(", ") || "a payment was made"}`;
    },
    remove: async () => {
      await admin.from("households").delete().eq("id", household_id);
      await Promise.all(Object.values(people).map((p) => admin.auth.admin.deleteUser(p.profileId)));
    },
  };
}
