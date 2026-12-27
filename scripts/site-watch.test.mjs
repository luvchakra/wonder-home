import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { judge, look, overall, PATHS, pathsAt } from "./site-watch.mjs";

const answers = (...list) => {
  const asked = [];
  return { asked, ask: async (url) => { asked.push(url); const next = list.shift() ?? list.at(-1); if (next instanceof Error) throw next; return new Response(null, next); }, wait: async () => {} };
};

test("a good answer is up; an error page, a missing deployment and a paused one are down", () => {
  assert.equal(judge(200, false), "up");
  for (const status of [500, 503, 404, 402, 403, 307]) assert.equal(judge(status, false), "down", String(status));
});

test("Vercel's bot check says nothing about the app", () => {
  assert.equal(judge(403, true), "unknown");
  assert.equal(judge(429, false), "unknown");
});

test("one bad moment is not an outage", async () => {
  const site = answers({ status: 503 }, new Error("reset"), { status: 200 });
  assert.equal((await look("https://x.test", site)).state, "up");
  assert.equal(site.asked.length, 3);
});

test("three failures in a row are", async () => {
  assert.deepEqual(await look("https://x.test", answers({ status: 503 }, { status: 503 }, { status: 503 })), { state: "down", detail: "answered 503" });
  assert.equal((await look("https://x.test", answers(new Error("a"), new Error("b"), new Error("c")))).state, "down");
});

test("down wins, and up needs every address", () => {
  assert.equal(overall(["up", "down"]), "down");
  assert.equal(overall(["up", "unknown"]), "unknown");
  assert.equal(overall(["up", "up"]), "up");
});

test("readiness is asked for every time, the sign-in page every quarter hour", () => {
  const at = (minute) => pathsAt(new Date(Date.UTC(2026, 11, 27, 9, minute)));
  for (const minute of [0, 17, 31, 49]) assert.deepEqual(at(minute), PATHS);
  for (const minute of [5, 10, 25, 59]) assert.deepEqual(at(minute), ["/api/v1/health/ready"]);
  assert.deepEqual(pathsAt(new Date(Date.UTC(2026, 11, 27, 9, 10)), true), PATHS);
});

test("the watch runs on its own schedule too, not only when the database asks for it", () => {
  const watch = readFileSync(new URL("../.github/workflows/site-watch.yml", import.meta.url), "utf8");
  assert.match(watch, /^ {2}schedule:/m);
  assert.match(watch, /^ {2}workflow_call:/m);
  assert.match(readFileSync(new URL("../.github/workflows/delivery-clock.yml", import.meta.url), "utf8"), /uses: \.\/\.github\/workflows\/site-watch\.yml/);
});
