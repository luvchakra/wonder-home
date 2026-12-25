import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { day, spokenDay } from "./days.mjs";
import { requireLocal } from "./family.mjs";
import { costOf, startMeter } from "./meter.mjs";
import { scenarios } from "./scenarios.mjs";

const call = (meter, body) => fetch(`${meter.url}/v1/messages`, { method: "POST", body: JSON.stringify(body) });
const ask = { model: "claude-haiku-5-5", max_tokens: 1000, messages: [{ role: "user", content: "hello" }] };

/** Stands in for Anthropic: answers every call with the usage given, and counts them. */
async function provider(usage) {
  let seen = 0;
  const server = createServer((request, response) => {
    seen += 1;
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ usage }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen: () => seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("made-up families are only ever put in a database on this machine", () => {
  assert.throws(() => requireLocal("https://example.supabase.co"));
  assert.throws(() => requireLocal("https://127.0.0.1.example.com"));
  assert.ok(requireLocal("http://127.0.0.1:54321"));
});

test("a free run sends nothing and counts every call", async () => {
  const meter = await startMeter({ mode: "count" });
  const answer = await call(meter, ask);
  await meter.close();
  assert.equal(answer.status, 503);
  assert.equal(answer.headers.get("x-should-retry"), "false");
  assert.equal(meter.calls.length, 1);
  assert.equal(meter.summary().spent, 0);
});

test("a paid run needs a budget, and stops before passing it", async () => {
  await assert.rejects(startMeter({ mode: "live", key: "k" }));
  const upstream = await provider({ input_tokens: 10, output_tokens: 1000 });
  // One call can cost at most a little over $0.0005; the budget holds two, not three.
  const meter = await startMeter({ mode: "live", key: "k", budget: 0.0012, upstream: upstream.url });
  const answers = [];
  for (let i = 0; i < 4; i += 1) {
    const answer = await call(meter, ask);
    await answer.text();
    answers.push(answer.status);
  }
  await meter.close();
  await upstream.close();
  assert.deepEqual(answers, [200, 200, 503, 503]);
  assert.equal(upstream.seen(), 2);
  assert.ok(meter.summary().spent <= 0.0012);
});

test("calls sent together can't pass the budget between them", async () => {
  const upstream = await provider({ input_tokens: 10, output_tokens: 1000 });
  const meter = await startMeter({ mode: "live", key: "k", budget: 0.0012, upstream: upstream.url });
  const answers = await Promise.all(Array.from({ length: 6 }, () => call(meter, ask).then((a) => a.status)));
  await meter.close();
  await upstream.close();
  assert.equal(answers.filter((s) => s === 200).length, 2);
});

test("a model with no price is counted as the dearest, never as free", () => {
  assert.equal(costOf("claude-something-new", { input_tokens: 1e6 }), costOf("claude-opus-5-6", { input_tokens: 1e6 }));
});

test("every scenario has its own id and says what a good answer is", () => {
  const all = scenarios();
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  for (const s of all) for (const step of s.steps) assert.ok(step.check || step.want, `${s.id} has a step with no "want"`);
});

test("after midnight, tomorrow is the day just begun, as WonderHome takes it", () => {
  const night = new Date("2026-12-25T18:52:00Z"); // 00:22 on the 26th in India
  const noon = new Date("2026-12-26T06:30:00Z");
  assert.equal(spokenDay(1, night).iso, "2026-12-26");
  assert.equal(spokenDay(1, noon).iso, day(1, noon).iso);
});
