import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { decide } from "./release-test-site.mjs";
import { wayIn } from "./release-way-in.mjs";

test("a version goes on the test site once, and never over a newer one", () => {
  assert.equal(decide({ sameFiles: false, alreadyOnTest: false }), "push");
  assert.equal(decide({ sameFiles: true, alreadyOnTest: false }), "keep");
  assert.equal(decide({ sameFiles: false, alreadyOnTest: true }), "newer");
});

test("the token goes to the test site and a build about to go live, and to no other address", async (t) => {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 600 })).toString("base64url");
  t.mock.method(globalThis, "fetch", async () => Response.json({ value: `h.${body}.s` }));
  t.mock.method(console, "error", () => {});
  Object.assign(process.env, { ACTIONS_ID_TOKEN_REQUEST_URL: "https://github.example/token?a=1", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x" });
  assert.deepEqual(Object.keys(await wayIn("https://test.home.wonderapps.biz/ai")), ["x-vercel-trusted-oidc-idp-token"]);
  assert.deepEqual(Object.keys(await wayIn("https://wonder-home-p13qu8j30-wonder-home-team.vercel.app/")), ["x-vercel-trusted-oidc-idp-token"]);
  for (const other of ["https://home.wonderapps.biz/", "http://test.home.wonderapps.biz/", "https://test.home.wonderapps.biz.example.com/", "https://someone-else.vercel.app/", "https://wonder-home-a1-wonder-home-team.vercel.app.example.com/", "https://nqadkrxwzivnpqtolloq.supabase.co/auth", undefined])
    assert.deepEqual(await wayIn(other), {}, String(other));
});

test("only a production build of main, from the live project, starts a release", () => {
  const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
  // Vercel's signal arrives here, and only a production build of main in the live project passes.
  const signal = read("release-start.yml").match(/^ {4}if: (.*)$/m)[1];
  assert.match(signal, /^github\.event_name != 'repository_dispatch' \|\| \(/);
  assert.match(signal, /client_payload\.environment == 'production' &&/);
  assert.match(signal, /client_payload\.git\.ref == 'main' &&/);
  assert.match(signal, /client_payload\.project\.id == 'prj_kQ8Yy1VUSvw8NncR9O0zMW72wHkz' &&/);
  // The release itself starts from a merge to main or by hand, never straight from Vercel's signal.
  const triggers = read("release.yml").match(/^on:\n([\s\S]*?)^permissions:/m)[1];
  assert.match(triggers, /push:\n {4}branches: \[main\]/);
  assert.doesNotMatch(triggers, /repository_dispatch|pull_request/);
  // Its helpers are started by the release, once each: not by the merge, nor by Vercel's signal that it is live.
  const starts = (name) => read(name).match(/^on:\n([\s\S]*?)^permissions:/m)[1];
  assert.doesNotMatch(starts("release-start.yml"), /push:/);
  assert.doesNotMatch(starts("release-tests.yml"), /push:|repository_dispatch/);
});
