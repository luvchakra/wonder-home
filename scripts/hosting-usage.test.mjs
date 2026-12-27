import assert from "node:assert/strict";
import { test } from "node:test";

import { readUsage } from "./hosting-usage.mjs";

const cpu = (days, included = 4) => ({ allowances: [{ name: "Active CPU", used: days.reduce((sum, day) => sum + day, 0), included, unit: "hours", periods: days.map((used) => ({ used })) }] });
const month = (each, last = []) => [...Array(31 - last.length).fill(each), ...last];

test("a steady, light month is fine", () => {
  const [row] = readUsage(cpu(month(0.04)));
  assert.equal(row.look, false);
  assert.equal(row.runsOutIn, null);
});

test("a few heavy days say when it would run out, before the warning line is reached", () => {
  const [row] = readUsage(cpu(month(0.01, [0.42, 0.5, 0.45, 0.1])));
  assert.ok(row.percent < 50, String(row.percent));
  assert.equal(row.look, true);
  assert.ok(row.runsOutIn > 0 && row.runsOutIn < 10, String(row.runsOutIn));
});

test("past half, and past all of it, need a look", () => {
  assert.equal(readUsage(cpu(month(0.07)))[0].look, true);
  assert.equal(readUsage(cpu(month(0.2)))[0].runsOutIn, 0);
});

test("an answer with nothing in it is an error, not a good day", () => {
  assert.throws(() => readUsage({ allowances: [] }));
  assert.throws(() => readUsage({}));
});
