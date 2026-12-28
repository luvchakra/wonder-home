#!/usr/bin/env node
/**
 * Hosting's "Ignored Build Step" (`ignoreCommand` in vercel.json): ends with 0 to skip a build, with 1 to build.
 * It skips only when nothing that reaches the site has changed since the last version that was built. Any doubt
 * builds: an unknown file, a commit that isn't in the copy, a build that no merge asked for. Migrations always build.
 *
 *   node scripts/site-changed.mjs [more/folders/ or files …]
 *
 * Name folders with a slash at the end, from the root of the repository. release.mjs asks the same question, so a
 * merge that builds nothing gets no release and no live check either.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** What no page is made of. A Markdown file counts only in the root, because one elsewhere may be a page's text. */
const NOT_THE_SITE = ["docs/", ".github/", ".claude/", "tests/", "e2e/", "smoke/", "scripts/release.mjs", "playwright.config.ts", "playwright.smoke.config.ts"];

/** The files that make a build necessary. */
export function siteFiles(files, more = []) {
  const quiet = [...NOT_THE_SITE, ...more];
  return files.filter((f) => /(^|\/)migrations\//.test(f) || !(/^[^/]+\.md$/i.test(f) || quiet.some((q) => (q.endsWith("/") ? f.startsWith(q) : f === q))));
}

/** Why it has to be built, or nothing when the build can be skipped. */
export function whyBuild(env, more = [], cwd = process.cwd(), now = Date.now()) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const before = env.VERCEL_GIT_PREVIOUS_SHA;
  if (!/^[0-9a-f]{40}$/.test(before ?? "")) return "it isn't known which version was built last";
  try {
    const sha = git("rev-parse", "HEAD");
    if (sha === before) return "this version is built again on purpose";
    // A deploy hook or a redeploy builds a commit that has been there for a while, to pick up something else.
    if (!env.RELEASE_CHECK && now - Number(git("log", "-1", "--format=%ct")) * 1000 > 15 * 60_000) return "no merge asked for this build";
    // --no-renames: a file moved out of the site is a change to the site.
    const files = git("-c", "core.quotepath=off", "diff", "--name-only", "--no-renames", before, sha).split("\n").filter(Boolean);
    return siteFiles(files, more)[0] ?? "";
  } catch {
    return "the version built last isn't in this copy of the repository";
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const why = whyBuild(process.env, process.argv.slice(2));
  console.log(why ? `Build: ${why}` : "Skip: nothing that reaches the site has changed since the last build.");
  process.exit(why ? 1 : 0);
}
