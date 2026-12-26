#!/usr/bin/env node
/**
 * Puts a version of main on the test site, for the release pipeline (docs/releases.md).
 *
 *   node scripts/release-test-site.mjs put     push RELEASE_SHA to branch `test`
 *   node scripts/release-test-site.mjs await   wait until the test site and its database have it; prints its version
 *
 * `put` never rewrites the branch. It adds one commit on top of `test` whose
 * files are exactly RELEASE_SHA's, so nothing is merged and nothing conflicts.
 * It touches code only: the sample family and the shared sign-ins stay.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { wayIn } from "./release-way-in.mjs";

const SITE = "https://test.home.wonderapps.biz";
const WAIT_MINUTES = 20;

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** What to do with a version, given what the test site has. */
export function decide({ sameFiles, alreadyOnTest }) {
  if (sameFiles) return "keep";
  return alreadyOnTest ? "newer" : "push";
}

function isAncestor(older, newer) {
  try {
    git("merge-base", "--is-ancestor", older, newer);
    return true;
  } catch {
    return false;
  }
}

function put() {
  const sha = process.env.RELEASE_SHA;
  git("fetch", "--quiet", "origin", "test");
  const tip = git("rev-parse", "FETCH_HEAD");
  const tree = git("rev-parse", `${sha}^{tree}`);
  const what = decide({ sameFiles: git("rev-parse", `${tip}^{tree}`) === tree, alreadyOnTest: isAncestor(sha, tip) });
  if (what === "push") {
    const [name, email] = git("log", "-1", "--format=%an%n%ae", sha).split("\n");
    const version = git("-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit-tree", tree, "-p", tip, "-p", sha, "-m", `Test site: ${git("log", "-1", "--format=%s", sha)}`);
    git("push", "--quiet", "origin", `${version}:refs/heads/test`);
  }
  // A version the test site has already moved past (a rollback) is not put back over a newer one.
  console.log({ keep: "The test site already has these files.", newer: "The test site has a newer version; left as it is.", push: "Put on the test site." }[what]);
}

/** Migrations the test database lacks; the "Test environment database" workflow applies them on the same merge. */
function migrationsMissing() {
  const said = execFileSync("node", ["scripts/test-env/migrate.mjs", "--dry-run"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return Number(/^(\d+) of /.exec(said)?.[1] ?? 1);
}

/** The commit on `test` that carries RELEASE_SHA's files, once `put` has added it. */
function versionOnTest(sha) {
  git("fetch", "--quiet", "origin", "test");
  const [tip, tree] = git("log", "-1", "--format=%H %T", "FETCH_HEAD").split(" ");
  return tree === git("rev-parse", `${sha}^{tree}`) ? tip.slice(0, 12) : null;
}

async function until() {
  const sha = process.env.RELEASE_SHA;
  let last = "";
  for (const end = Date.now() + WAIT_MINUTES * 60_000; Date.now() < end; await wait(10)) {
    const wanted = versionOnTest(sha);
    let now = "not on branch test";
    if (wanted) {
      const answer = await fetch(`${SITE}/api/version`, { redirect: "manual", headers: await wayIn(SITE), signal: AbortSignal.timeout(15_000) }).catch(() => null);
      const version = answer?.status === 200 ? (await answer.json().catch(() => ({}))).version : null;
      now = version === wanted ? `${migrationsMissing()} migrations to come` : answer?.status === 302 ? "Vercel's sign-in answered" : `version ${version ?? answer?.status ?? "unknown"}`;
    }
    if (now !== last) console.error((last = now));
    if (now.startsWith("0 ")) return console.log(wanted);
  }
  throw new Error(`The test site didn't have ${sha.slice(0, 12)} within ${WAIT_MINUTES} minutes: ${last}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const command = { put, await: until }[process.argv[2]];
  if (!command) {
    console.error("Say put or await.");
    process.exit(2);
  }
  Promise.resolve()
    .then(command)
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}
