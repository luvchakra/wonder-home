import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { siteFiles, whyBuild } from "./site-changed.mjs";

const repo = mkdtempSync(join(tmpdir(), "site-"));
const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd: repo, encoding: "utf8" }).trim();
const commit = (file) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), String(Math.random()));
  git("add", "-A");
  git("commit", "-qm", file);
  return git("rev-parse", "HEAD");
};
git("init", "-q");
const why = (before, env = {}, more = [], now) => whyBuild({ VERCEL_GIT_PREVIOUS_SHA: before, ...env }, more, repo, now);

test("only files that never reach the site are left out; anything unknown is built", () => {
  const quiet = ["docs/a.md", "README.md", ".github/workflows/ci.yml", "tests/a.test.ts", "e2e/a.spec.ts", "smoke/a.ts"];
  assert.deepEqual(siteFiles(quiet), []);
  const site = ["src/a.tsx", "src/content/page.md", "public/docs/a.pdf", "package-lock.json", "vercel.json", "supabase/migrations/1.sql", "docs/migrations/1.sql", "docsite/a.md", "scripts/site-changed.mjs"];
  assert.deepEqual(siteFiles(site), site);
  assert.deepEqual(siteFiles(["videos/a.mp4", "db/migrations/2.sql"], ["videos/", "db/"]), ["db/migrations/2.sql"]);
});

test("it compares with the version built last, so a site change whose build was dropped isn't lost", () => {
  const built = commit("src/a.ts");
  commit("docs/a.md");
  assert.equal(why(built), "");
  commit("src/b.ts");
  commit("docs/b.md");
  assert.equal(why(built), "src/b.ts");
  // Moved out of the site: a page is gone.
  const before = git("rev-parse", "HEAD");
  git("mv", "src/b.ts", "docs/b.ts");
  git("commit", "-qm", "move");
  assert.equal(why(before), "src/b.ts");
});

test("any doubt builds: nothing built before, an unknown commit, and a build no merge asked for", () => {
  const before = git("rev-parse", "HEAD");
  const now = commit("docs/c.md");
  for (const doubt of ["", "x", "f".repeat(40), now]) assert.notEqual(why(doubt), "", doubt);
  const later = Date.now() + 60 * 60_000; // a deploy hook on a commit that has been there for an hour
  assert.equal(why(before, {}, [], later), "no merge asked for this build");
  assert.equal(why(before, { RELEASE_CHECK: "1" }, [], later), "");
});

/** WonderHome's own wrapper, as hosting runs it: true when it builds. */
const builds = (env) => {
  mkdirSync(join(repo, "scripts"), { recursive: true });
  for (const file of ["site-changed.mjs", "vercel-should-build.sh"]) copyFileSync(new URL(file, import.meta.url), join(repo, "scripts", file));
  return spawnSync("bash", ["scripts/vercel-should-build.sh"], { cwd: repo, env: { PATH: process.env.PATH, RELEASE_CHECK: "1", ...env } }).status !== 0;
};

test("hosting asks this rule, and WonderHome's paper folders are left out", () => {
  assert.match(JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).ignoreCommand, /scripts\/vercel-should-build\.sh/);
  const before = commit("apps/web/app/page.tsx");
  for (const file of ["tracking/a.md", "backlogs/a.md", "design/a.png", "security/a.json", "e2e-release/a.spec.ts"]) commit(file);
  const env = { VERCEL_GIT_COMMIT_REF: "main", VERCEL_GIT_PREVIOUS_SHA: before };
  assert.equal(builds(env), false);
  assert.equal(builds({ ...env, VERCEL_GIT_PREVIOUS_SHA: "" }), true, "not known what was built last");
  commit("packages/core/src/a.ts");
  assert.equal(builds(env), true);
});

test("only main and test build, and test always does", () => {
  const env = { VERCEL_GIT_PREVIOUS_SHA: commit("apps/web/b.ts") };
  commit("docs/d.md");
  assert.equal(builds({ ...env, VERCEL_GIT_COMMIT_REF: "test" }), true);
  assert.equal(builds({ VERCEL_GIT_COMMIT_REF: "claude/x" }), false);
});
