import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { buildOpenApiDocument } from "@wonderhome/core/api/openapi";

import { describeCall, enter, guess, install, isOurs, learned, learnFromZod, OURS, serviceWrites, settle, target, THEIRS, world, type Person } from "./test/world";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), refresh: vi.fn(), updateTag: vi.fn(), unstable_cache: (read: unknown) => read }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (work: () => unknown) => void world.later.push(typeof work === "function" ? work : () => work) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [...world.cookies].map(([name, value]) => ({ name, value })), get: (name: string) => (world.cookies.has(name) ? { name, value: world.cookies.get(name) } : undefined), set: () => undefined, delete: () => undefined, has: (name: string) => world.cookies.has(name) }),
  headers: async () => new Headers({ host: "home.world.test", "x-forwarded-for": "203.0.113.9" }),
}));

/**
 * Every address the app answers, asked by people it should refuse and with
 * bodies that make no sense. Found from the source, so a new route is covered
 * the day it is written.
 */
const APP = join(__dirname, "app");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
type Route = { file: string; method: string; path: string; params: string[] };

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /^route\.tsx?$/.test(name) ? [path] : [];
  });

const routes: Route[] = files(APP).flatMap((path) => {
  const source = readFileSync(path, "utf8");
  const parts = relative(APP, path).split(sep).slice(0, -1).filter((part) => !/^\(.*\)$/.test(part));
  return METHODS.filter((method) => new RegExp(`export (async function|const) ${method}\\b|export \\{[^}]*\\b${method}\\b`).test(source)).map((method) => ({
    file: relative(APP, path),
    method,
    path: `/${parts.join("/")}`,
    params: parts.flatMap((part) => /^\[(?:\.\.\.)?(\w+)\]$/.exec(part)?.[1] ?? []),
  }));
});
const named = (route: Route) => `${route.method} ${route.path}`;

/** Anyone may ask these, by design; each says nothing about a household it was not given the key to. */
const OPEN: Record<string, string> = {
  "GET /api/v1/health": "Is the service up.",
  "GET /api/v1/health/ready": "Is the service ready.",
  "GET /api/version": "Which build is answering.",
  "GET /api/v1/openapi": "The API's own description.",
  "POST /api/v1/security/csp-report": "Browsers report here.",
  "GET /e/[token]/card": "An invitation's picture, by its secret link; a plain one for a link that is not.",
  "GET /meals/recipe-card/[id]": "A dish's picture; a plain one for a dish that is not there.",
};
/** A signed-in person's own things, which a stranger to the household has too. */
const THEIR_OWN = ["GET /api/v1/me", "GET /api/v1/me/view", "GET /api/v1/households", "GET /settings/search-index"];

async function ask(route: Route, body: string | null) {
  const handlers = (await import(join(APP, route.file))) as Record<string, (request: Request, context: unknown) => Promise<Response>>;
  const params = Object.fromEntries(route.params.map((name) => [name, String(guess(name))]));
  const url = `https://home.world.test${route.path.replace(/\[(?:\.\.\.)?(\w+)\]/g, (_, name: string) => encodeURIComponent(params[name]!))}`;
  const request = new NextRequest(url, { method: route.method, headers: { "content-type": "application/json", origin: "https://home.world.test" }, ...(route.method === "GET" || body === null ? {} : { body }) });
  try {
    const response = await handlers[route.method]!(request, { params: Promise.resolve(params) });
    await settle();
    return { status: response.status, problem: "" };
  } catch (error) {
    await settle();
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return { status: 307, problem: "" };
    if (digest.startsWith("NEXT_")) return { status: 404, problem: "" };
    return { status: 500, problem: `threw ${String(error).slice(0, 120)}` };
  }
}

/** Asked again with what the route said it wanted, until it has nothing more to say. */
async function askFitting(route: Route, person: Person, full: boolean) {
  learned.clear();
  let answer = { status: 0, problem: "" };
  for (let turn = 0; turn < 6; turn += 1) {
    const before = JSON.stringify([...learned]);
    enter(person, full);
    answer = await ask(route, JSON.stringify(Object.fromEntries(learned)));
    if (before === JSON.stringify([...learned])) break;
  }
  return answer;
}
const broke = (route: Route, answer: { status: number; problem: string }) => (answer.status >= 500 ? [`${named(route)}: ${answer.status} ${answer.problem}`] : []);

describe("every address the app answers", () => {
  beforeAll(() => {
    install();
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
    learnFromZod();
  });

  it("finds the app's routes, and only real ones are listed as open", () => {
    const found = new Set(routes.map(named));
    expect(routes.length).toBeGreaterThan(130);
    expect([...Object.keys(OPEN), ...THEIR_OWN].filter((name) => !found.has(name))).toEqual([]);
  });

  it("is described in the API's own document, when it is under /api/v1", () => {
    const described = new Set(Object.keys((buildOpenApiDocument() as { paths: object }).paths));
    const missing = [...new Set(routes.filter((route) => route.path.startsWith("/api/v1/")).map((route) => route.path.slice("/api/v1".length).replace(/\[(\w+)\]/g, "{$1}")))].filter((path) => !described.has(path));
    expect(missing).toEqual([]);
  });

  for (const full of [false, true]) {
    const rows = full ? "where the service key finds a row for everything" : "where there is nothing to find";
    it.each(["signed out", "no household", "outsider"] as Person[])(`gives and changes nothing for someone %s, ${rows}`, async (person) => {
      target.household = person === "outsider" ? THEIRS : OURS;
      const found: string[] = [];
      for (const route of routes) {
        const answer = await askFitting(route, person, full);
        found.push(...broke(route, answer));
        if (answer.status < 300 && !(named(route) in OPEN) && !(person !== "signed out" && THEIR_OWN.includes(named(route)))) found.push(`${named(route)}: answered ${answer.status}`);
        // What a write is about has to be the household asked for: their own reminders catching up is theirs.
        for (const call of serviceWrites()) if (call.url.includes(target.household) || call.body.includes(target.household)) found.push(`${named(route)}: wrote with the service key: ${describeCall(call)}`);
        for (const call of world.calls) if (!isOurs(call) && !call.url.startsWith("data:")) found.push(`${named(route)}: asked ${new URL(call.url).host}`);
      }
      expect(found).toEqual([]);
    }, 60_000);
  }

  it.each(["child", "helper", "admin"] as Person[])("never breaks for a %s", async (person) => {
    target.household = OURS;
    const found: string[] = [];
    for (const route of routes) found.push(...broke(route, await askFitting(route, person, false)));
    expect(found).toEqual([]);
  }, 60_000);

  it.each(["", "null", "[]", "{", '"text"', "1", JSON.stringify({ name: "x".repeat(100_000) }), '{"__proto__":{"admin":true}}'])("never breaks on the body %j", async (body) => {
    target.household = OURS;
    const found: string[] = [];
    for (const person of ["signed out", "admin"] as Person[])
      for (const route of routes) {
        learned.clear();
        enter(person);
        found.push(...broke(route, await ask(route, body)));
      }
    expect(found).toEqual([]);
  }, 60_000);
});
