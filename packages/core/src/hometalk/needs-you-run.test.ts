import { describe, expect, it } from "vitest";

import { memoryDatabase } from "../notifications/test-support";
import { runNeedsYouDeadlines } from "./needs-you-run";

/**
 * "Nothing waits" end to end on an in-memory database: the one-time pass in
 * miniature. Items sent weeks ago are asked about from when they were sent,
 * so their defaults are already due and are applied in the same pass.
 */
const NOW = new Date("2026-11-14T12:00:00Z");
const OLD = "2026-11-01T05:00:00Z";
/** `home_send_items`' own CHECKs a step could break: a routed item has its table and id together, and only a routed one has them. */
const HOME_SEND_CHECKS = {
  home_send_items: (row: Record<string, unknown>) => (row.routed_table == null) === (row.routed_id == null) && (row.routed_table == null || row.status === "routed"),
};
const PAGE = "Home | About us | Contact us\nAccept all cookies. Privacy Policy. © 2026 Example. All rights reserved.";

function seed() {
  return memoryDatabase({
    households: [{ id: "h1", timezone: "Asia/Kolkata" }],
    household_members: [
      { id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" },
      { id: "kid", household_id: "h1", member_type: "child", status: "active", profile_id: null },
    ],
    policies: [],
    needs_you_items: [],
    conversation_actions: [
      { id: "p1", household_id: "h1", approval_status: "proposed", created_at: "2026-11-10T05:00:00Z" },
      { id: "p2", household_id: "h1", approval_status: "proposed", created_at: "2026-11-14T10:00:00Z" },
    ],
    jobs: [],
    home_send_items: [
      { id: "page", household_id: "h1", status: "classified", classified_kind: "unknown", raw_text: PAGE, readable: true, retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "plumber", household_id: "h1", status: "classified", classified_kind: "unknown", raw_text: "Plumber Ramesh, call before monsoon", readable: true, retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "garbled", household_id: "h1", status: "failed", failure_reason: "unreadable", raw_text: "pls chk", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "garbled2", household_id: "h1", status: "failed", failure_reason: "unreadable", raw_text: "pls chk", retry_count: 1, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "notice", household_id: "h1", status: "classified", classified_kind: "school_item", raw_text: "Rehearsal", title: "Rehearsal", readable: true, retry_count: 0, created_by_member_id: "kid", created_at: OLD, updated_at: OLD },
      { id: "bill-held", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Water bill", title: "Water", readable: true, retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "elec", household_id: "h1", status: "routed", classified_kind: "bill", title: "Electricity", due: "2026-11-16", created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      { id: "milk", household_id: "h1", status: "routed", classified_kind: "grocery_item", title: "Milk", created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
    ],
    homesend_changes: [
      { id: "c1", household_id: "h1", intake_id: "elec", domain: "bill", entity_id: "b1", confirmation_state: "unconfirmed", undone_at: null, created_at: OLD },
      { id: "c2", household_id: "h1", intake_id: "milk", domain: "grocery_item", entity_id: "g1", confirmation_state: "unconfirmed", undone_at: null, created_at: OLD },
    ],
  });
}

describe("the deadlines step", () => {
  it("ends every waiting item as something and applies due defaults, never touching money's confirmation", async () => {
    const { client, tables } = seed();
    const result = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    const item = (id: string) => tables.home_send_items!.find((row) => row.id === id)!;

    expect(item("page")).toMatchObject({ status: "archived", archive_reason: "not_household" });
    expect(item("plumber")).toMatchObject({ status: "archived", archive_reason: "kept_as_note" });
    // Read once more another way, before anyone is asked.
    expect(item("garbled")).toMatchObject({ status: "failed", retry_count: 1 });
    expect(tables.jobs!.some((job) => (job.payload as { itemId?: string }).itemId === "garbled")).toBe(true);
    // Read again already, its sender not in HomeTalk right now: set aside with its reason, nobody asked (2026-11-20 review).
    expect(item("garbled2")).toMatchObject({ status: "archived", archive_reason: "unreadable" });
    expect(tables.needs_you_items!.some((row) => row.subject_id === "garbled2")).toBe(false);
    // A child's notice HomeSend couldn't complete: kept as a note at once, no question (2026-11-20).
    expect(item("notice")).toMatchObject({ status: "archived", archive_reason: "kept_as_note" });
    expect(tables.needs_you_items!.some((row) => row.subject_id === "notice")).toBe(false);
    // A bill held on the money switch is left to part B (recorded as Checking): no question, no note.
    expect(item("bill-held").status).toBe("classified");
    expect(tables.needs_you_items!.some((row) => row.subject_id === "bill-held")).toBe(false);

    // Checking: no "Looks right?" by default (2026-11-20). Both stay Checking, in the daily summary with Undo.
    expect(tables.homesend_changes!.map((row) => row.confirmation_state)).toEqual(["unconfirmed", "unconfirmed"]);
    expect(tables.needs_you_items!).toEqual([]);

    // HomeTalk proposals: the one 48 hours old closes as not done; the fresh one stays.
    expect(tables.conversation_actions!.map((row) => row.approval_status)).toEqual(["expired", "proposed"]);
    expect(result).toMatchObject({ ready: true, notes: 2, setAside: 2, readAgain: 1, proposalsClosed: 1, asked: 0, defaulted: 0 });
    expect(tables.needs_you_items!.filter((row) => row.status === "open")).toEqual([]);

    // A second pass changes nothing.
    const again = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(again).toMatchObject({ defaulted: 0, asked: 0, notes: 0, setAside: 0, readAgain: 0 });
  });

  it("with the Admin's \"Ask me to confirm entries still Checking\" on, asks Looks right as before: grocery kept as read, money kept Checking", async () => {
    const { client, tables } = seed();
    tables.policies!.push({ household_id: "h1", category: "ai_autonomy", name: "Ask me to confirm entries still Checking", active: true, rule: { on: true } });
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.homesend_changes!.find((row) => row.id === "c2")).toMatchObject({ confirmation_state: "confirmed", confirmed_by_member_id: null });
    expect(tables.homesend_changes!.find((row) => row.id === "c1")!.confirmation_state).toBe("unconfirmed");
    expect(tables.needs_you_items!.find((row) => row.subject_id === "elec")).toMatchObject({ source: "homesend_check", status: "defaulted", answer: "keep_checking" });
  });

  it("asks the sender only about a money amount read with doubt, defaulting to keep it Checking", async () => {
    const { client, tables } = seed();
    Object.assign(tables.home_send_items!.find((row) => row.id === "elec")!, { extracted: { title: "Electricity", amount: 2140, currency: "INR" }, check: { unverified: ["the original, which can't be checked word by word"] } });
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    const question = tables.needs_you_items!.find((row) => row.subject_id === "elec");
    expect(question).toMatchObject({ source: "homesend_amount", recipient_member_id: "m1", default_answer: "keep_checking", status: "defaulted" });
    expect((question!.prompt as { title: string }).title).toBe("Electricity · ₹2,140");
    expect(tables.homesend_changes!.find((row) => row.id === "c1")!.confirmation_state).toBe("unconfirmed");
    expect(tables.needs_you_items!.some((row) => row.subject_id === "milk")).toBe(false);
  });

  it("closes a HomeTalk question chain about anything but the amount, leaving the entry Checking (2026-11-20)", async () => {
    const { client, tables } = seed();
    const chain = { version: 1, recipientMemberId: "m1", base: 0.8, percent: 95, planned: [{ field: "title", mode: "confirm" }, { field: "dueDate", mode: "fill" }], answered: [], open: { field: "title", mode: "confirm", ordinal: 1 }, done: null };
    Object.assign(tables.home_send_items!.find((row) => row.id === "milk")!, { checking: chain, understanding: { checking: chain } });
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    const milk = tables.home_send_items!.find((row) => row.id === "milk")!;
    expect((milk.understanding as { checking: { open: unknown; done: string } }).checking).toMatchObject({ open: null, done: "please_check" });
    expect(tables.homesend_changes!.find((row) => row.id === "c2")!.confirmation_state).toBe("unconfirmed");
  });

  it("withdraws open questions no longer asked (a waiting item's question, Looks right with the switch off)", async () => {
    const { client, tables } = seed();
    const open = { household_id: "h1", status: "open", default_at: "2026-11-20T00:00:00Z", expires_at: "2026-11-21T00:00:00Z" };
    tables.needs_you_items!.push({ ...open, id: "r2", source: "homesend_waiting", subject_id: "plumber" }, { ...open, id: "r3", source: "homesend_check", subject_id: "milk" });
    const result = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.needs_you_items!.filter((row) => ["r2", "r3"].includes(row.id as string)).map((row) => row.status)).toEqual(["withdrawn", "withdrawn"]);
    expect(result.withdrawn).toBe(2);
    // What they asked about still ends as their default would have.
    expect(tables.home_send_items!.find((row) => row.id === "plumber")).toMatchObject({ status: "archived", archive_reason: "kept_as_note" });
  });

  it("asks a sender to send it again only while they are in HomeTalk", async () => {
    const { client, tables } = seed();
    tables.conversation_sessions = [{ id: "s1", household_id: "h1", member_id: "m1" }];
    tables.conversation_messages = [{ id: "t1", household_id: "h1", session_id: "s1", role: "member", created_at: "2026-11-14T11:55:00Z" }];
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.needs_you_items!.find((row) => row.subject_id === "garbled2")).toMatchObject({ source: "homesend_resend", recipient_member_id: "m1" });
  });

  it("withdraws a question whose entry was confirmed elsewhere (Mark paid, an edit)", async () => {
    const { client, tables } = seed();
    tables.needs_you_items!.push({ id: "q1", household_id: "h1", source: "homesend_amount", subject_id: "elec", status: "open", default_at: "2026-11-20T00:00:00Z", expires_at: "2026-11-21T00:00:00Z" });
    tables.homesend_changes!.find((row) => row.id === "c1")!.confirmation_state = "confirmed";
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.needs_you_items!.find((row) => row.id === "q1")).toMatchObject({ status: "withdrawn" });
  });

  it("applies no default when an Admin switched decision 4 off, and closes the question at 48 hours instead", async () => {
    const { client, tables } = seed();
    tables.policies!.push(
      { household_id: "h1", category: "ai_autonomy", name: "Apply a question's default after a day", active: true, rule: { on: false } },
      { household_id: "h1", category: "ai_autonomy", name: "Ask me to confirm entries still Checking", active: true, rule: { on: true } },
    );
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.homesend_changes!.find((row) => row.id === "c2")!.confirmation_state).toBe("unconfirmed");
    expect(tables.needs_you_items!.find((row) => row.subject_id === "milk")).toMatchObject({ status: "expired" });
  });

  it("updates a matched bill at once, marked Checking with Undo, asking nothing (2026-11-20 review)", async () => {
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      obligations: [
        { id: "b1", household_id: "h1", name: "Electricity bill", kind: "bill", payee: "BESCOM", amount_minor: 214000, currency: "INR", due_on: "2026-11-20", recurrence: null, bill_type: null, responsible_member_id: null, status: "active", requires_review: false, updated_at: OLD },
      ],
      home_send_items: [
        { id: "newer", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Electricity bill revised ₹2,380", title: "Electricity bill", due: "2026-11-20", readable: true, extracted: { title: "Electricity bill", amount: 2380, currency: "INR", dueDate: "2026-11-20", payee: "BESCOM" }, change: "update", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      ],
      homesend_changes: [],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    // No question and no 24-hour wait: one clear bill on record.
    expect(tables.needs_you_items!.some((row) => row.subject_id === "newer")).toBe(false);
    // The new amount is on the bill on record — not a second bill, nothing paid — marked Checking with what it replaced, for Undo.
    expect(tables.obligations).toHaveLength(1);
    expect(tables.obligations![0]).toMatchObject({ amount_minor: 238000, status: "active" });
    expect(tables.homesend_changes![0]).toMatchObject({ intake_id: "newer", entity_id: "b1", change_type: "updated", confirmation_state: "unconfirmed", previous: { amountMinor: 214000 } });
    expect(tables.home_send_items![0]).toMatchObject({ status: "routed", routed_id: "b1", review_decision: "updated" });
  });

  it("records a waiting bill that matches nothing as Checking where bills are recorded directly", async () => {
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      obligations: [],
      home_send_items: [
        { id: "water", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Water bill ₹640", title: "Water bill", due: "2026-11-09", readable: true, extracted: { title: "Water bill", amount: 640, currency: "INR", dueDate: "2026-11-09", payee: "BWSSB" }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      ],
      homesend_changes: [],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    const result = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(result.recorded).toBe(1);
    expect(tables.obligations).toHaveLength(1);
    expect(tables.obligations![0]).toMatchObject({ name: "Water bill", amount_minor: 64000, due_on: "2026-11-09" });
    expect(tables.homesend_changes![0]).toMatchObject({ intake_id: "water", domain: "bill", confirmation_state: "unconfirmed" });
    expect(tables.home_send_items![0]).toMatchObject({ status: "routed", routed_table: "obligations", review_decision: "auto_added" });
    // The next pass asks nothing (2026-11-20): the amount was in the words sent; it stays Checking.
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.needs_you_items!.some((row) => row.subject_id === "water")).toBe(false);
    expect(tables.obligations).toHaveLength(1);
  });

  it("under the Admin's \"Wait for review\", asks \"Add this bill?\" and adds it as Checking by default, with what's known (owner, 2026-11-20: \"record\")", async () => {
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [{ household_id: "h1", category: "ai_autonomy", name: "Money and health entries from HomeSend", active: true, rule: { value: "review" } }],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      obligations: [],
      home_send_items: [
        // No amount: record first couldn't add it; the default adds it with the amount left blank.
        { id: "gas", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Gas bill due 30 Nov", title: "Gas bill", due: "2026-11-30", readable: true, extracted: { title: "Gas bill", dueDate: "2026-11-30", payee: "Indane" }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
        // A document with two bills: each is added.
        { id: "doc", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Two bills", title: "Society dues", readable: true, extracted: { title: "Society dues" }, records: [{ key: "r1", domain: "bill", title: "Maintenance", date: "2026-12-01", amount: 2500, currency: "INR", payee: "Society" }, { key: "r2", domain: "bill", title: "Parking", date: null, amount: null, currency: null, payee: "Society" }], change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      ],
      homesend_changes: [],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    // The document's two bills are added at once (2026-11-20 review); only the gas bill was asked.
    expect(tables.needs_you_items!.filter((row) => row.source === "homesend_add").map((row) => [row.subject_id, row.status, row.answer])).toEqual([["gas", "defaulted", "add"], ["doc", "defaulted", "add"]]);
    const bills = tables.obligations!.map((row) => [row.name, row.amount_minor ?? null, row.due_on ?? null]);
    expect(bills).toEqual([["Gas bill", null, "2026-11-30"], ["Maintenance", 250000, "2026-12-01"], ["Parking", null, null]]);
    expect(tables.homesend_changes!.every((row) => row.confirmation_state === "unconfirmed")).toBe(true);
    expect(tables.homesend_changes!).toHaveLength(3);
    expect(tables.home_send_items!.map((row) => row.status)).toEqual(["routed", "routed"]);
  });

  it("under \"Wait for review\", adds a waiting receipt's lines and files a health document naming its sender privately for them, both Checking", async () => {
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1", display_name: "Kunal Mehta" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [{ household_id: "h1", category: "ai_autonomy", name: "Money and health entries from HomeSend", active: true, rule: { value: "review" } }],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      consumables: [],
      consumable_purchases: [],
      health_provenance: [],
      health_records: [],
      home_send_items: [
        { id: "rcpt", household_id: "h1", status: "classified", classified_kind: "receipt", raw_text: "FreshMart", title: "FreshMart", readable: true, extracted: { title: "FreshMart", merchant: "FreshMart", currency: "INR", documentDate: "2026-11-02", lines: [{ name: "Milk", quantity: 2, unit: "L", lineTotal: 120 }] }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
        { id: "lab", household_id: "h1", status: "classified", classified_kind: "health_document", raw_text: "Blood test", title: "Blood test", readable: true, extracted: { title: "Blood test", healthRecordType: "lab_result", documentDate: "2026-11-02", subjectMemberName: "Kunal" }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD },
      ],
      homesend_changes: [],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(tables.needs_you_items!.filter((row) => row.source === "homesend_add").map((row) => [row.subject_id, row.answer])).toEqual([["rcpt", "add"], ["lab", "add"]]);
    expect(tables.consumable_purchases).toHaveLength(1);
    expect(tables.health_records![0]).toMatchObject({ member_id: "m1", privacy_scope: "private" });
    expect(tables.homesend_changes!.map((row) => [row.domain, row.confirmation_state])).toEqual([["grocery_item", "unconfirmed"], ["purchase", "unconfirmed"], ["health_document", "unconfirmed"]]);
    expect(tables.home_send_items!.map((row) => row.status)).toEqual(["routed", "routed"]);
  });

  it("never files a health document naming someone else, or nobody, under its sender: asks the sender, and sets it aside by default (2026-11-20)", async () => {
    for (const review of ["review", "direct"]) {
      const lab = (id: string, extracted: Record<string, unknown>) => ({ id, household_id: "h1", status: "classified", classified_kind: "health_document", raw_text: "Blood test", title: "Blood test", readable: true, extracted: { title: "Blood test", healthRecordType: "lab_result", documentDate: "2026-11-02", ...extracted }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: OLD, updated_at: OLD });
      const { client, tables } = memoryDatabase({
        households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
        household_members: [
          { id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1", display_name: "Kunal Mehta" },
          { id: "m2", household_id: "h1", member_type: "adult", status: "active", profile_id: "u2", display_name: "Upasana Mehta" },
        ],
        household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
        policies: [{ household_id: "h1", category: "ai_autonomy", name: "Money and health entries from HomeSend", active: true, rule: { value: review } }],
        needs_you_items: [],
        conversation_actions: [],
        jobs: [],
        health_provenance: [],
        health_records: [],
        home_send_items: [lab("other", { subjectMemberName: "Upasana", people: ["Upasana"] }), lab("nobody", {})],
        homesend_changes: [],
        audit_events: [],
      }, [], HOME_SEND_CHECKS);
      await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
      // One "Who is this for?" each, to the sender only; its 24-hour default sets it aside. Never "Add", never filed.
      expect(tables.needs_you_items!.map((row) => [row.source, row.subject_id, row.recipient_member_id, row.default_answer, row.status])).toEqual([
        ["homesend_health_for", "other", "m1", "set_aside", "defaulted"],
        ["homesend_health_for", "nobody", "m1", "set_aside", "defaulted"],
      ]);
      expect(tables.health_records).toEqual([]);
      expect(tables.homesend_changes).toEqual([]);
      expect(tables.home_send_items!.map((row) => [row.status, row.archive_reason])).toEqual([["archived", "health_not_claimed"], ["archived", "health_not_claimed"]]);
    }
  });

  it("marks the bill a payment message paid, as Checking, and records one with no bill on its own (2026-11-20 review)", async () => {
    const payment = (id: string, payee: string, amount: number) => ({
      id, household_id: "h1", status: "classified", classified_kind: "receipt", raw_text: `Rs ${amount} debited to ${payee} via UPI`, title: `Paid to ${payee}`, readable: true,
      extracted: { title: `Paid to ${payee}`, payee, amount, currency: "INR", documentDate: "2026-11-13" },
      understanding: { kind: "receipt", safety: { instructionsIgnored: false }, payment: { amount, currency: "INR", payee, paidOn: "2026-11-13", method: "upi" } },
      payment: { amount, currency: "INR", payee, paidOn: "2026-11-13", method: "upi" },
      change: "new", retry_count: 0, created_by_member_id: "m1", created_at: "2026-11-14T11:00:00Z", updated_at: "2026-11-14T11:00:00Z",
    });
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      obligations: [
        { id: "b1", household_id: "h1", name: "Electricity", kind: "utility", payee: "BESCOM", amount_minor: 124000, currency: "INR", due_on: "2026-11-20", recurrence: "one_off", status: "expected" },
        { id: "b2", household_id: "h1", name: "Broadband", kind: "utility", payee: "Airtel", amount_minor: 99900, currency: "INR", due_on: "2026-11-18", recurrence: "one_off", status: "expected" },
      ],
      obligation_history: [],
      home_send_items: [payment("pay-bescom", "BESCOM", 1240), payment("pay-airtel", "Airtel", 4500), payment("pay-ravi", "Ravi Dairy", 300)],
      homesend_changes: [{ id: "c-b1", household_id: "h1", intake_id: "elec-sent", domain: "bill", entity_id: "b1", change_type: "created", confirmation_state: "unconfirmed", undone_at: null, created_at: OLD }],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    const result = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(result.payments).toBe(3);
    // Paid: the bill is marked paid, Undo keeps what it replaced, and the bill's own Checking entry is confirmed by the payment.
    expect(tables.obligations!.find((row) => row.id === "b1")!.status).toBe("paid");
    expect(tables.homesend_changes!.find((row) => row.intake_id === "pay-bescom")).toMatchObject({ entity_id: "b1", change_type: "updated", confirmation_state: "unconfirmed", previous: { payment: expect.objectContaining({ previous: expect.objectContaining({ status: "expected" }) }) } });
    expect(tables.homesend_changes!.find((row) => row.id === "c-b1")).toMatchObject({ confirmation_state: "confirmed", confirmed_basis: "payment_proof" });
    // A different amount never marks the bill paid: recorded on its own and flagged for the nightly question.
    expect(tables.obligations!.find((row) => row.id === "b2")!.status).toBe("expected");
    const airtel = tables.home_send_items!.find((row) => row.id === "pay-airtel")!;
    expect(airtel).toMatchObject({ status: "routed", routed_table: "obligations" });
    expect((airtel.understanding as { payment: { outcome: string; billId: string } }).payment).toMatchObject({ outcome: "conflict", billId: "b2" });
    // No bill: a paid one-off, Checking.
    expect(tables.obligations!.find((row) => row.name === "Paid to Ravi Dairy")).toMatchObject({ status: "paid", amount_minor: 30000, recurrence: "one_off" });
    expect(tables.homesend_changes!.filter((row) => row.intake_id !== "elec-sent").every((row) => row.confirmation_state === "unconfirmed")).toBe(true);
    // Nothing asked, nothing paid by WonderHome: only records of what the household paid.
    expect(tables.needs_you_items).toEqual([]);
  });

  it("adds a bill record first couldn't add at once, as Checking, when money isn't on \"Wait for review\" (2026-11-20)", async () => {
    const { client, tables } = memoryDatabase({
      households: [{ id: "h1", timezone: "Asia/Kolkata", owner_member_id: "m1" }],
      household_members: [{ id: "m1", household_id: "h1", member_type: "adult", status: "active", profile_id: "u1" }],
      household_roles: [{ household_id: "h1", member_id: "m1", role: "head" }],
      policies: [],
      needs_you_items: [],
      conversation_actions: [],
      jobs: [],
      obligations: [],
      home_send_items: [
        { id: "gas", household_id: "h1", status: "classified", classified_kind: "bill", raw_text: "Gas bill due 30 Nov", title: "Gas bill", due: "2026-11-30", readable: true, extracted: { title: "Gas bill", dueDate: "2026-11-30", payee: "Indane" }, change: "new", retry_count: 0, created_by_member_id: "m1", created_at: NOW.toISOString(), updated_at: NOW.toISOString() },
      ],
      homesend_changes: [],
      audit_events: [],
    }, [], HOME_SEND_CHECKS);
    const result = await runNeedsYouDeadlines(client, { now: NOW, householdIds: ["h1"], sweep: false, judgeFor: async () => null });
    expect(result).toMatchObject({ added: 1, asked: 0 });
    expect(tables.needs_you_items).toEqual([]);
    expect(tables.obligations!.map((row) => [row.name, row.amount_minor ?? null])).toEqual([["Gas bill", null]]);
    expect(tables.homesend_changes![0]).toMatchObject({ intake_id: "gas", confirmation_state: "unconfirmed" });
  });
});
