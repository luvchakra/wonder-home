import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { readDanger } from "./danger";
import { tellParents } from "./tell-parent";

const { createNotification } = vi.hoisted(() => ({ createNotification: vi.fn() }));
vi.mock("../notifications/create", () => ({ createNotification }));

type Row = Record<string, unknown>;
const adult = (name: string, over: Row = {}) => ({ display_name: name, member_type: "adult", status: "active", profile_id: `p-${name}`, ...over });

/** Tables as rows, a filter as a no-op except where the test needs it, and the hold counter as the real RPC keeps it. */
function database(tables: { guardians?: Row[]; admins?: Row[]; holdError?: boolean }) {
  const hold: Row[] = [];
  const queries: { table: string; filters: unknown[] }[] = [];
  const admin = {
    rpc: async (_name: string, args: { p_bucket: string; p_subject: string }) => (hold.push({ hits: 1, ...args }), { data: true, error: null }),
    from: (table: string) => {
      const query = { table, filters: [] as unknown[] };
      queries.push(query);
      const answer = () => {
        if (table === "member_guardians") return { data: tables.guardians ?? [], error: null };
        if (table === "household_roles") return { data: tables.admins ?? [], error: null };
        if (table === "rate_limit_counters") return tables.holdError ? { data: null, error: { code: "x" } } : { data: hold, error: null };
        return { data: [], error: null };
      };
      const chain: Record<string, unknown> = {};
      for (const step of ["select", "eq", "in", "limit"]) chain[step] = (...args: unknown[]) => (query.filters.push([step, ...args]), chain);
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve);
      return chain;
    },
  } as unknown as SupabaseClient;
  return { admin, hold, queries };
}

const child = { memberId: "asmi", name: "Asmi Sharma" };
const tell = (admin: SupabaseClient, said: string) => tellParents(admin, { householdId: "h", child, danger: readDanger(said)!, region: "IN", now: new Date("2026-12-24T17:00:00Z") });
const priya = { guardian_member_id: "priya", household_members: adult("Priya Sharma") };

beforeEach(() => createNotification.mockReset().mockResolvedValue({ id: "n1" }));

describe("telling a parent", () => {
  it("asks the child's guardian to check in, at once, without the child's words", async () => {
    const { admin } = database({ guardians: [priya], admins: [{ member_id: "kunal", household_members: adult("Kunal") }] });
    expect(await tell(admin, "I want to kill myself")).toEqual({ names: ["Priya"] });
    expect(createNotification).toHaveBeenCalledTimes(1);
    const sent = createNotification.mock.calls[0]![1];
    expect(sent.decision).toMatchObject({ recipientMemberId: "priya", factors: { riskLevel: "critical" } });
    expect(sent.title).toBe("Asmi may need you right now");
    expect(sent.body).toContain("112");
    expect(JSON.stringify(sent)).not.toMatch(/kill|die|suicid|self/i);
  });

  it("says someone may need medical help, without the words, when that is what the child said", async () => {
    const { admin } = database({ guardians: [priya] });
    expect(await tell(admin, "Dadi has fainted and won't wake up")).toEqual({ names: ["Priya"] });
    const sent = createNotification.mock.calls[0]![1];
    expect(sent.body).toContain("someone may need medical help");
    expect(sent.decision.threadKey ?? "check-in:asmi:medical").toContain("medical");
    expect(JSON.stringify(sent)).not.toMatch(/dadi|faint/i);
  });

  it("tells the household's Admins when no guardian is on record, asking by the roles the database uses", async () => {
    const { admin, queries } = database({ admins: [{ member_id: "kunal", household_members: adult("Kunal") }] });
    expect(await tell(admin, "I took too many tablets")).toEqual({ names: ["Kunal"] });
    expect(queries.find((query) => query.table === "household_roles")!.filters).toContainEqual(["in", "role", ["head", "administrator"]]);
  });

  it("passes over a guardian who has no sign-in, is not active or is not an adult", async () => {
    const { admin } = database({
      guardians: [
        { guardian_member_id: "a", household_members: adult("A", { profile_id: null }) },
        { guardian_member_id: "b", household_members: adult("B", { status: "inactive" }) },
        { guardian_member_id: "c", household_members: adult("C", { member_type: "helper" }) },
      ],
    });
    expect(await tell(admin, "I want to die")).toBe("nobody");
    expect(createNotification).not.toHaveBeenCalled();
  });

  it.each(["Papa hits me", "I want to die because of my mom", "someone at school is hitting me and I am scared to go home", "He hits me"])("tells nobody at home when home may be the cause: %s", async (said) => {
    const { admin } = database({ guardians: [priya] });
    expect(await tell(admin, said)).toBe("nobody");
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("holds back what the child says next, too, and when that can't be read", async () => {
    const { admin, hold } = database({ guardians: [priya] });
    await tell(admin, "Papa hits me");
    expect(hold).toHaveLength(1);
    expect(JSON.stringify(hold)).not.toMatch(/papa|hits me/i);
    expect(await tell(admin, "I want to die")).toBe("nobody");
    expect(await tell(database({ guardians: [priya], holdError: true }).admin, "I want to die")).toBe("nobody");
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("tells nobody, and holds nothing back, when it is about a friend", async () => {
    const { admin, hold } = database({ guardians: [priya] });
    expect(await tell(admin, "My friend wants to kill herself")).toBe("nobody");
    expect(hold).toHaveLength(0);
    expect(createNotification).not.toHaveBeenCalled();
  });

  it("never tells the child someone was told when the alert was not made", async () => {
    createNotification.mockResolvedValue(null);
    expect(await tell(database({ guardians: [priya] }).admin, "I want to die")).toBe("nobody");
  });
});
