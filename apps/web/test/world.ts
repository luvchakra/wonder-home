import { vi } from "vitest";
import { z } from "zod";

/**
 * The app's own code against a made-up network, for the whole-application
 * sweeps (action-boundaries.test.ts, route-boundaries.test.ts). Nothing of the
 * app is replaced: real Supabase clients, real checks. Only `fetch` is ours,
 * so every read and write is seen with the key that carried it. A write with
 * the service key passes row-level security, so the code alone stands guard.
 */
export const SERVICE_KEY = "service-role-key-for-tests";
const HOST = "https://world.supabase.test";
export const OURS = "11111111-1111-4111-8111-111111111111";
export const THEIRS = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

export type Person = "signed out" | "no household" | "outsider" | "child" | "helper" | "admin";
export type Call = { method: string; url: string; path: string; service: boolean; body: string };

export const world = { person: "signed out" as Person, /** Whether the service key finds a row wherever it looks, so code that forgot to ask "may they?" goes on to its write. */ full: false, calls: [] as Call[], cookies: new Map<string, string>(), later: [] as (() => unknown)[] };

/** What a write of the service key may do for anybody: counting attempts is not changing anyone's data. */
const COUNTS_ONLY = /^\/rest\/v1\/rpc\/(consume_rate_limit|take_rate_limit|rate_limit\w*|\w*rate_limit\w*)$/;
/** Functions that only read, called with POST like any other. */
const READ_RPC = /^\/rest\/v1\/rpc\/(careers_key_read|platform_config_read)$/;

export const isOurs = (call: Call) => call.url.startsWith(HOST);
export const isWrite = (call: Call) =>
  isOurs(call)
    ? !["GET", "HEAD"].includes(call.method) && !COUNTS_ONLY.test(call.path) && !READ_RPC.test(call.path) && !call.path.startsWith("/auth/v1/token") && !/^\/storage\/v1\/object\/(sign|list)/.test(call.path)
    : true;
export const serviceWrites = () => world.calls.filter((call) => call.service && isWrite(call));
export const describeCall = (call: Call) => `${call.method} ${call.path}`;

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", "content-range": "0-0/0" } });

function membership() {
  const household = { id: OURS, name: "Ours", timezone: "Asia/Kolkata", status: "active", owner_member_id: OTHER_ID, key_member_id: null, household_subscriptions: { plan_key: "max", status: "active", current_period_start: null } };
  const type = world.person === "child" ? "child" : world.person === "helper" ? "helper" : "adult";
  return { id: MEMBER, household_id: OURS, profile_id: USER, display_name: "Member", member_type: type, status: "active", date_of_birth: type === "child" ? "2017-01-01" : null, avatar_path: null, households: household, household_roles: [{ role: type === "child" ? "child" : type === "helper" ? "househelper" : "admin", created_at: "2026-01-01T00:00:00Z" }] };
}

const anyRow = () => ({ id: OTHER_ID, household_id: target.household, member_id: OTHER_ID, status: "active", active: true, created_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z", name: "Row", title: "Row", kind: "row", metadata: {}, extracted: {}, payload: {} });

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input as RequestInfo, init);
  const url = new URL(request.url);
  const headers = request.headers;
  const service = headers.get("apikey") === SERVICE_KEY || (headers.get("authorization") ?? "").includes(SERVICE_KEY);
  const call = { method: request.method, url: request.url, path: url.pathname, service, body: ["GET", "HEAD"].includes(request.method) ? "" : await request.text().catch(() => "") };
  world.calls.push(call);
  if (!request.url.startsWith(HOST)) return json({ error: "no network in tests" }, 503);
  if (url.pathname === "/auth/v1/user") return world.person === "signed out" ? json({ msg: "no session" }, 401) : json({ id: USER, aud: "authenticated", role: "authenticated", email: "member@world.test", app_metadata: {}, user_metadata: {} });
  if (url.pathname.startsWith("/auth/v1/")) return json({ error: "invalid_grant", msg: "refused" }, 400);
  const one = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
  if (request.method === "GET" && url.pathname === "/rest/v1/household_members" && !["signed out", "no household"].includes(world.person)) {
    // A member reads their own household only: a filter naming another finds nothing.
    const asked = url.searchParams.get("household_id") ?? "";
    const rows = asked === "" || asked.includes(OURS) ? [membership()] : [];
    return one ? (rows[0] ? json(rows[0]) : json({ code: "PGRST116", message: "0 rows" }, 406)) : json(rows);
  }
  if (["GET", "HEAD"].includes(request.method) && service && world.full) return one ? json(anyRow()) : json([anyRow()]);
  if (["GET", "HEAD"].includes(request.method)) return one ? json({ code: "PGRST116", message: "0 rows", details: "The result contains 0 rows" }, 406) : json([]);
  if (url.pathname === "/rest/v1/rpc/list_webhook_subscriptions") return json([]);
  // Row-level security refuses every write these people try with their own key.
  if (!service) return json({ code: "42501", message: "new row violates row-level security policy" }, 403);
  return one ? json({ id: OTHER_ID }) : json([{ id: OTHER_ID }], 201);
}

export function enter(person: Person, full = false) {
  world.person = person;
  world.full = full;
  world.calls = [];
  world.later = [];
  world.cookies.clear();
  if (person !== "signed out") {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const expires = Math.floor(Date.now() / 1000) + 3600;
    const token = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: USER, email: "member@world.test", role: "authenticated", aud: "authenticated", exp: expires })}.${Buffer.from("signature").toString("base64url")}`;
    const session = { access_token: token, refresh_token: "refresh", token_type: "bearer", expires_in: 3600, expires_at: expires, user: { id: USER, aud: "authenticated", email: "member@world.test" } };
    world.cookies.set("sb-world-auth-token", `base64-${part(session)}`);
  }
}

/** Runs what the code left for after the response. */
export async function settle() {
  for (let turn = 0; turn < 5 && world.later.length > 0; turn += 1) for (const work of world.later.splice(0)) await Promise.resolve().then(work).catch(() => undefined);
}

export function install() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", HOST);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-key-for-tests");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
  vi.stubGlobal("fetch", answer);
}

/** One of these fits nearly every pattern the app asks for. */
const SAMPLES = [OTHER_ID, "2026-12-24", "2026-12", "09:00", "2026-12-24T09:00:00Z", "INR", "IN", "en", "en-IN", "electricity", "+919800000000", "r1", "1", "Text", "laundry.ready", "2016-09-18", "17:30", "A".repeat(43), "0".repeat(64)];

/** Input that fits: guessed from a field's name, then corrected by what zod says it wanted. */
export const learned = new Map<string, unknown>();
type Issue = { code?: string; path?: PropertyKey[]; expected?: string; values?: unknown[]; format?: string; pattern?: string; origin?: string; minimum?: number; errors?: Issue[][] };
const BY_TYPE: Record<string, unknown> = { number: 1, int: 1, boolean: true, array: [], object: {}, record: {}, string: "Text" };
const BY_FORMAT: Record<string, unknown> = { email: "someone@world.test", url: "https://world.test/", date: "2026-12-24", time: "09:00", datetime: "2026-12-24T09:00:00Z" };

function learn(issue: Issue, above: PropertyKey[] = []) {
  const path = [...above, ...(issue.path ?? [])];
  // A choice of shapes: what its first one wanted.
  if (issue.code === "invalid_union") for (const inner of issue.errors?.[0] ?? []) learn(inner, path);
  const key = path.findLast((part): part is string => typeof part === "string");
  if (key === undefined) return;
  if (issue.code === "invalid_value" && issue.values?.length) learned.set(key, issue.values[0]);
  else if (issue.code === "invalid_format" && issue.format === "uuid") learned.set(key, ID(key));
  else if (issue.code === "invalid_format" && issue.format && issue.format in BY_FORMAT) learned.set(key, BY_FORMAT[issue.format]);
  else if (issue.code === "invalid_format" && issue.pattern) {
    const [, body = "", flags = ""] = /^\/(.*)\/([a-z]*)$/.exec(issue.pattern) ?? [];
    const fits = SAMPLES.find((sample) => new RegExp(body, flags).test(sample));
    if (fits !== undefined) learned.set(key, fits);
  } else if (issue.code === "invalid_type" && issue.expected && issue.expected in BY_TYPE) learned.set(key, BY_TYPE[issue.expected]);
  else if (issue.code === "too_small" && issue.origin === "array") learned.set(key, [ID(key)]);
  else if (issue.code === "too_small" && issue.origin === "string") learned.set(key, "Text ".repeat(20).slice(0, Math.max(4, issue.minimum ?? 4)));
}

/** Every schema the app reads input with says what it wanted; the next try gives it that. */
export function learnFromZod() {
  for (const schema of [z.object({}), z.string(), z.uuid(), z.array(z.string()), z.enum(["a"]), z.union([z.string()]), z.discriminatedUnion("a", [z.object({ a: z.literal("a") })])]) {
    type Read = (...args: unknown[]) => { success: boolean; error?: { issues: Issue[] } };
    const type = Object.getPrototypeOf(schema) as object;
    // zod hands each schema its methods through a getter, bound to it.
    const method = Object.getOwnPropertyDescriptor(type, "safeParse")!;
    Object.defineProperty(type, "safeParse", {
      configurable: true,
      get() {
        const read = method.get!.call(this) as Read;
        const learning: Read = (...args) => {
          const result = read(...args);
          if (!result.success) for (const issue of result.error?.issues ?? []) learn(issue);
          return result;
        };
        // The getter keeps its own answer on the schema; ours takes that place, or only the first read would teach.
        Object.defineProperty(this, "safeParse", { configurable: true, writable: true, value: learning });
        return learning;
      },
    });
  }
}

export const target = { household: OURS };
const ID = (key: string) => (/household/i.test(key) ? target.household : OTHER_ID);

export function guess(key: string): unknown {
  if (learned.has(key)) return learned.get(key);
  if (/ids$/i.test(key)) return [OTHER_ID];
  if (/id$/i.test(key)) return ID(key);
  if (/email/i.test(key)) return "someone@world.test";
  if (/phone|number/i.test(key)) return "+919800000000";
  if (/(on|date|day|from|until|to)$/i.test(key)) return "2026-12-24";
  if (/at$/i.test(key)) return "2026-12-24T09:00:00Z";
  if (/time/i.test(key)) return "09:00";
  if (/amount|quantity|minutes|count|percent|limit|price/i.test(key)) return "5";
  if (/currency/i.test(key)) return "INR";
  if (/url|href/i.test(key)) return "https://world.test/";
  if (/password/i.test(key)) return "Longenough-1-password";
  return "Text";
}

export class FittingForm extends FormData {
  override get(key: string): FormDataEntryValue | null {
    const value = guess(key);
    return value === undefined || value === null ? null : Array.isArray(value) ? String(value[0] ?? "") : String(value);
  }
  override getAll(key: string): FormDataEntryValue[] {
    const value = guess(key);
    return (Array.isArray(value) ? value : [value]).map(String);
  }
  /** For `Object.fromEntries(formData)`: every field learned so far. */
  override *entries(): FormDataIterator<[string, FormDataEntryValue]> {
    for (const key of new Set(["householdId", ...learned.keys()])) yield [key, String(this.get(key) ?? "")];
  }
  override [Symbol.iterator](): FormDataIterator<[string, FormDataEntryValue]> {
    return this.entries();
  }
  override has(): boolean {
    return true;
  }
}

/** An object that has every field asked of it, each fitting. */
export function fittingObject(): Record<string, unknown> {
  return new Proxy({} as Record<string, unknown>, { get: (_, key) => (typeof key === "symbol" || key === "then" || key === "toJSON" ? undefined : key === "constructor" ? Object : guess(key)), has: () => true });
}
