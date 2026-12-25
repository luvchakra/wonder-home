import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { describeCall, enter, fittingObject, FittingForm, guess, install, isOurs, learned, learnFromZod, OURS, serviceWrites, settle, target, THEIRS, world, type Person } from "./test/world";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), refresh: vi.fn(), updateTag: vi.fn(), unstable_cache: (read: unknown) => read }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (work: () => unknown) => void world.later.push(typeof work === "function" ? work : () => work) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [...world.cookies].map(([name, value]) => ({ name, value })), get: (name: string) => (world.cookies.has(name) ? { name, value: world.cookies.get(name) } : undefined), set: () => undefined, delete: () => undefined, has: (name: string) => world.cookies.has(name) }),
  headers: async () => new Headers({ host: "home.world.test", "x-forwarded-for": "203.0.113.9" }),
}));

/**
 * Every server action in the app, called as people who may not use it. A server
 * action is an address anybody can post to, whatever screen shows its button, so
 * each has to refuse by itself. The actions are found from the source: a new one
 * is covered the day it is written.
 */
const APP = join(__dirname, "app");
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : []; });

type Param = { name: string; type: string };
type Action = { file: string; name: string; params: Param[] };
function actionsOf(path: string): Action[] {
  const source = readFileSync(path, "utf8");
  if (!/^\s*["']use server["']/.test(source)) return [];
  return [...source.matchAll(/export async function (\w+)\s*\(/g)].map((match) => {
    let depth = 1; let end = match.index! + match[0].length; const start = end;
    while (depth > 0) { const c = source[end++]!; if ("([{".includes(c)) depth += 1; else if (")]}".includes(c)) depth -= 1; }
    const text = source.slice(start, end - 1);
    const params: string[] = []; let level = 0; let current = "";
    for (const c of text) { if ("([{<".includes(c)) level += 1; if (")]}>".includes(c)) level -= 1; if (c === "," && level === 0) { params.push(current); current = ""; } else current += c; }
    if (current.trim()) params.push(current);
    return { file: relative(APP, path), name: match[1]!, params: params.map((param) => { const [name, ...type] = param.split(":"); return { name: name!.trim().replace("?", ""), type: type.join(":").trim() }; }) };
  });
}
const actions = files(APP).flatMap(actionsOf);
const IDLE = { status: "idle", message: null, error: null, tone: null, field: null };

const fitting = (action: Action) => action.params.map(({ name, type }) => (/^_?(prev|state)/i.test(name) ? IDLE : /FormData/.test(type) ? new FittingForm() : /^string\[\]|Array</.test(type) ? [guess(name)] : /^string/.test(type) ? guess(name) : /^boolean/.test(type) ? true : /^number/.test(type) ? 1 : fittingObject()));

type Outcome = { result?: unknown; redirected?: string; threw?: Error };
async function run(action: Action, args: unknown[]): Promise<Outcome> {
  const actionModule = (await import(join(APP, action.file))) as Record<string, (...args: unknown[]) => Promise<unknown>>;
  try {
    const result = await actionModule[action.name]!(...args);
    await settle();
    return { result };
  } catch (error) {
    await settle();
    const digest = (error as { digest?: string }).digest ?? "";
    return digest.startsWith("NEXT_") ? { redirected: digest } : { threw: error as Error };
  }
}
async function runFitting(action: Action, person: Person, full = false) {
  let last: Outcome = {};
  learned.clear();
  for (let turn = 0; turn < 6; turn += 1) {
    const before = learned.size + JSON.stringify([...learned.values()]);
    enter(person, full);
    last = await run(action, fitting(action));
    if (before === learned.size + JSON.stringify([...learned.values()])) break;
  }
  return last;
}


/** Values nobody types into the form: too long, markup, SQL, a null byte, numbers that are not. */
const HOSTILE = ["", "null", "x".repeat(20_000), "'; drop table households; --", "<script>alert(1)</script>", "../../etc/passwd", "\u0000", "-1", "NaN", "1e309", '{"$ne":null}'];

function hostile(action: Action, bad: string): unknown[] {
  const form = new FormData();
  Object.assign(form, { get: () => bad, getAll: () => [bad], has: () => true, entries: () => [["householdId", bad]][Symbol.iterator](), [Symbol.iterator]: () => [["householdId", bad]][Symbol.iterator]() });
  const object = new Proxy({}, { get: (_, key) => (typeof key === "symbol" || key === "then" ? undefined : bad), has: () => true });
  return action.params.map(({ name, type }) => (/^_?(prev|state)/i.test(name) ? IDLE : /FormData/.test(type) ? form : /^string/.test(type) ? bad : bad === "null" ? null : object));
}

/** Every action, called by `person`; what broke the rule, by name. */
async function sweep(person: Person, full: boolean, broken: (action: Action, out: Outcome) => string[]) {
  target.household = person === "outsider" ? THEIRS : OURS;
  const found: string[] = [];
  let reached = 0;
  for (const action of actions) {
    const out = await runFitting(action, person, full);
    if (world.calls.length > 0) reached += 1;
    for (const problem of broken(action, out)) found.push(`${action.name}: ${problem}`);
  }
  return { found, reached };
}
const outside = () => world.calls.filter((call) => !isOurs(call)).map((call) => `asked ${new URL(call.url).host}`);
const claimsDone = (out: Outcome) => (out.result !== null && typeof out.result === "object" && ("notice" in out.result || ("ok" in out.result && out.result.ok === true)) ? [`says it is done: ${JSON.stringify(out.result).slice(0, 120)}`] : []);

/** What a child or a helper may set off with the service key, each only about themselves. */
const THEIR_OWN: Record<string, string> = {
  "savePushSubscriptionAction /rest/v1/push_subscriptions": "Their own device: the endpoint moves to whoever holds it now.",
  "addBeliefAction /rest/v1/certification_items": "HomeBrain offers a helper \"Tell WonderHome something\"; a child is refused.",
  "confirmItIsYouAction /rest/v1/step_up_verifications": "Counting their own password attempts.",
  "addTriviaTopicAction /rest/v1/trivia_topics": "A child's own trivia topic.",
  "addTriviaTopicAction /rest/v1/trivia_refill_queue": "A child's own trivia topic.",
  "triviaNextAction /rest/v1/trivia_shown": "A child's own trivia card.",
  "disconnectInstamartAction /rest/v1/instamart_connections": "Their own Instamart sign-in, by their member id.",
  "disconnectInstamartAction /rest/v1/instamart_tokens": "Their own Instamart sign-in, by their member id.",
  "disconnectInstamartAction /rest/v1/instamart_oauth_states": "Their own Instamart sign-in, by their member id.",
};
/** Answers the same to everybody on purpose. */
const SAYS_THE_SAME_TO_ALL = ["requestPasswordReset"];

describe("every server action, by people who may not", () => {
  beforeAll(() => {
    install();
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    learnFromZod();
  });

  it("finds the app's actions", () => {
    expect(actions.length).toBeGreaterThan(300);
  });

  for (const full of [false, true]) {
    const rows = full ? "where the service key finds a row for everything" : "where there is nothing to find";
    it.each(["signed out", "no household", "outsider"] as Person[])(`changes nothing for someone %s, ${rows}`, async (person) => {
      const { found, reached } = await sweep(person, full, (action, out) => [
        ...serviceWrites().map((call) => `wrote with the service key: ${describeCall(call)}`),
        ...outside(),
        ...(SAYS_THE_SAME_TO_ALL.includes(action.name) ? [] : claimsDone(out)),
      ]);
      expect(found).toEqual([]);
      // The input has to fit for the check behind it to be tested; most actions must get that far.
      if (person !== "signed out") expect(reached).toBeGreaterThan(actions.length * 0.75);
    }, 60_000);

    it.each(["child", "helper"] as Person[])(`lets a %s write past row-level security only about themselves, ${rows}`, async (person) => {
      const { found } = await sweep(person, full, (action) =>
        serviceWrites().filter((call) => !(`${action.name} ${call.path}` in THEIR_OWN)).map((call) => `wrote with the service key: ${describeCall(call)}`),
      );
      expect(found).toEqual([]);
    }, 60_000);
  }

  it.each(HOSTILE.map((bad) => [bad.slice(0, 24), bad]))("refuses %j in every field, without falling over", async (_, bad) => {
    const found: string[] = [];
    target.household = OURS;
    for (const action of actions) {
      learned.clear();
      enter("admin", true);
      const out = await run(action, hostile(action, bad));
      for (const call of serviceWrites()) found.push(`${action.name}: wrote with the service key: ${describeCall(call)}`);
      for (const asked of outside()) found.push(`${action.name}: ${asked}`);
      if (out.threw instanceof TypeError || out.threw instanceof RangeError) found.push(`${action.name}: ${out.threw.message}`);
    }
    expect(found).toEqual([]);
  }, 60_000);
});
