import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createConnection, readConnectionSecrets, updateConnection } from "../connections/repository";
import { connectionSessionStore } from "../portals/session-repository";
import { readSchoolPortalCredentials, setSchoolPortalCredentials } from "../school/portal-credentials";
import { countUnsealedSecrets, sealSavedSecrets } from "./seal-saved-secrets";
import { SEALING_KEY_VARIABLE, canSealSecrets, isSealed, openSecret, sealSecret, sealedOwner } from "./sealed-secret";

vi.mock("../api/audit", () => ({ auditChange: vi.fn(async () => undefined) }));

type Row = Record<string, unknown>;

/** Just enough of the client: tables in memory, equality filters, insert / update / upsert / select. */
function memory(tables: Record<string, Row[]>) {
  const filtersSeen: unknown[] = [];
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    const filters: [string, unknown][] = [];
    let change: Row | null = null;
    const run = () => {
      const hit = rows.filter((row) => filters.every(([key, value]) => row[key] === value));
      if (change) for (const row of hit) Object.assign(row, change);
      return hit;
    };
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      eq: (key: string, value: unknown) => (filters.push([key, value]), filtersSeen.push(value), query),
      update: (values: Row) => ((change = values), query),
      insert: (values: Row) => {
        const row = { id: `${table}-${rows.length + 1}`, ...values };
        rows.push(row);
        filters.push(["id", row.id]);
        return query;
      },
      upsert: (values: Row, options: { onConflict: string }) => {
        const existing = rows.find((row) => row[options.onConflict] === values[options.onConflict]);
        if (existing) Object.assign(existing, values);
        else rows.push({ ...values });
        return query;
      },
      single: async () => ({ data: run()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
    };
    return query;
  };
  return { client: { from } as never, tables, filtersSeen };
}

const KEY = randomBytes(32).toString("base64url");

beforeEach(() => vi.stubEnv(SEALING_KEY_VARIABLE, KEY));
afterEach(() => vi.unstubAllEnvs());

describe("sealing a password (HOME-32)", () => {
  it("opens to the same words, and never writes the same thing twice", () => {
    const one = sealSecret("पासवर्ड p@ss", "row:1");
    expect(isSealed(one)).toBe(true);
    expect(one).not.toContain("p@ss");
    expect(sealSecret("पासवर्ड p@ss", "row:1")).not.toBe(one);
    expect(openSecret(one, "row:1")).toBe("पासवर्ड p@ss");
  });

  it("does not open for another row, with another key, once altered, or with no key", () => {
    const value = sealSecret("p@ss", "row:1");
    expect(() => openSecret(value, "row:2")).toThrow(/wrong key or damaged/);
    expect(() => openSecret(value, "row:1", { [SEALING_KEY_VARIABLE]: randomBytes(32).toString("base64url") })).toThrow(/wrong key or damaged/);
    expect(() => openSecret(`${value.slice(0, -3)}AAA`, "row:1")).toThrow(/wrong key or damaged/);
    expect(() => openSecret(value, "row:1", {})).toThrow(/is not set/);
  });

  it("refuses to save without a proper key, and still opens what was saved before", () => {
    expect(canSealSecrets({})).toBe(false);
    expect(canSealSecrets({ [SEALING_KEY_VARIABLE]: "too-short" })).toBe(false);
    expect(() => sealSecret("p@ss", "row:1", {})).toThrow(/nothing was saved/);
    expect(openSecret("saved-earlier", "row:1", {})).toBe("saved-earlier");
  });
});

describe("what reaches the database", () => {
  it("a connection's password is encrypted on create and on edit, and the server reads it back", async () => {
    const db = memory({});
    const id = await createConnection(db.client, { householdId: "h1", name: "School", connectorType: "browser-automation", params: { url: "https://school.example", username: "parent", password: "first-one" }, actorMemberId: "m1" });
    expect(JSON.stringify(db.tables)).not.toContain("first-one");
    expect(await readConnectionSecrets(db.client, id)).toEqual({ password: "first-one" });
    await updateConnection(db.client, { householdId: "h1", id, connectorType: "browser-automation", params: { url: "https://school.example", username: "parent", password: "second-one" } });
    expect(JSON.stringify(db.tables)).not.toContain("second-one");
    expect(await readConnectionSecrets(db.client, id)).toEqual({ password: "second-one" });
  });

  it("with no key, nothing is saved: not even the connection's name", async () => {
    vi.stubEnv(SEALING_KEY_VARIABLE, "");
    const db = memory({});
    await expect(createConnection(db.client, { householdId: "h1", name: "School", connectorType: "browser-automation", params: { password: "first-one" }, actorMemberId: "m1" })).rejects.toThrow(/nothing was saved/);
    expect(db.tables).toEqual({});
  });

  it("a school portal's password and a kept website session are encrypted too", async () => {
    const db = memory({});
    await setSchoolPortalCredentials(db.client, { householdId: "h1", integrationId: "i1", portalUrl: "https://school.example", username: "parent", password: "portal-pass", setByMemberId: "m1" });
    const store = connectionSessionStore(db.client, { householdId: "h1", connectionId: "c1" });
    await store.save({ storage: "cookie-jar" });
    expect(JSON.stringify(db.tables)).not.toMatch(/portal-pass|cookie-jar/);
    expect((await readSchoolPortalCredentials(db.client, "i1"))?.password).toBe("portal-pass");
    expect(await store.load()).toEqual({ storage: "cookie-jar" });
  });
});

describe("encrypting what was saved before", () => {
  const saved = () =>
    memory({
      school_portal_credentials: [{ integration_id: "i1", portal_url: "u", username: "parent", password: "old-portal", updated_at: "t1" }],
      connection_secrets: [
        { connection_id: "c1", secret: { password: "old-site" }, updated_at: "t2" },
        { connection_id: "c2", secret: { password: sealSecret("new-site", sealedOwner.connection("c2", "password")) }, updated_at: "t3" },
      ],
      portal_sessions: [
        { id: "s1", integration_id: null, connection_id: "c1", session: "old-session", updated_at: "t4" },
        { id: "s2", integration_id: "i1", connection_id: null, session: null, updated_at: "t5" },
      ],
    });

  it("replaces each one once, each still opens, and no password is ever a filter", async () => {
    const db = saved();
    expect(await countUnsealedSecrets(db.client)).toBe(3);
    expect(await sealSavedSecrets(db.client)).toEqual({ sealed: 3, skipped: 0 });
    expect(JSON.stringify(db.tables)).not.toMatch(/old-portal|old-site|old-session/);
    expect(JSON.stringify(db.filtersSeen)).not.toMatch(/old-/);
    expect((await readSchoolPortalCredentials(db.client, "i1"))?.password).toBe("old-portal");
    expect(await readConnectionSecrets(db.client, "c1")).toEqual({ password: "old-site" });
    expect(await readConnectionSecrets(db.client, "c2")).toEqual({ password: "new-site" });
    expect(await connectionSessionStore(db.client, { householdId: "h1", connectionId: "c1" }).load()).toEqual({ storage: "old-session" });
    expect(await countUnsealedSecrets(db.client)).toBe(0);
    expect(await sealSavedSecrets(db.client)).toEqual({ sealed: 0, skipped: 0 });
  });

  it("changes nothing without a key", async () => {
    const db = saved();
    vi.stubEnv(SEALING_KEY_VARIABLE, "");
    await expect(sealSavedSecrets(db.client)).rejects.toThrow(/nothing was saved/);
    expect(JSON.stringify(db.tables)).toContain("old-portal");
  });
});
