#!/usr/bin/env node
/**
 * Is the live site up? Asked from outside, by .github/workflows/site-watch.yml,
 * because a site that is down can't say so itself (crash alerts, 2026-12-24).
 *
 *   node scripts/site-watch.mjs [origin]
 *
 * Asks for the readiness check (the app and its database) and the sign-in
 * page. Prints one line per address and writes `state=` for the workflow:
 *
 *   up       every address answered well
 *   down     an address failed three times in a row, about 40 seconds
 *   unknown  Vercel's bot check stood in the way, so the app was never asked
 *   quiet    the readiness check answered well and the sign-in page wasn't due
 *
 * Every page asked for uses the free plan's server time (docs/vercel-usage.md), so the readiness check is asked for
 * every time and the sign-in page every quarter of an hour. A quiet run closes nothing: only a full look says "up".
 *
 * Needs nothing installed and no secret. The exit code is 0 for all four.
 */
import { appendFileSync } from "node:fs";

export const PATHS = ["/api/v1/health/ready", "/sign-in"];

/** What this run asks for: everything in the first five minutes of each quarter hour, or when not started by the five-minute clock. */
export function pathsAt(now, everything = false) {
  return everything || now.getUTCMinutes() % 15 < 5 ? PATHS : PATHS.slice(0, 1);
}
const TRIES = 3;
const WAIT_MS = 20_000;
const TIMEOUT_MS = 15_000;

/** What one answer means. A bot check is Vercel answering for the app, which says nothing of the app. */
export function judge(status, mitigated) {
  if (status === 429 || (status === 403 && mitigated)) return "unknown";
  return status >= 200 && status < 300 ? "up" : "down";
}

export async function look(url, { ask = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  let last = { state: "down", detail: "no answer" };
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    try {
      const response = await ask(url, { redirect: "manual", headers: { "user-agent": "WonderHome-site-watch" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      last = { state: judge(response.status, response.headers.has("x-vercel-mitigated")), detail: `answered ${response.status}` };
    } catch (thrown) {
      last = { state: "down", detail: thrown?.name === "TimeoutError" ? `no answer in ${TIMEOUT_MS / 1000} s` : "could not be reached" };
    }
    if (last.state === "up") return last;
    if (attempt < TRIES) await wait(WAIT_MS);
  }
  return last;
}

/** Down if anything is down; up only if everything is. */
export function overall(states) {
  if (states.includes("down")) return "down";
  return states.every((state) => state === "up") ? "up" : "unknown";
}

async function main() {
  const origin = (process.argv[2] ?? "https://home.wonderapps.biz").replace(/\/+$/, "");
  const paths = pathsAt(new Date(), process.env.WATCH_EVERYTHING === "true");
  const seen = await Promise.all(paths.map(async (path) => ({ path, ...(await look(`${origin}${path}`)) })));
  const detail = seen.map(({ path, detail }) => `${path} ${detail}`).join("; ");
  const found = overall(seen.map((one) => one.state));
  const state = found === "up" && paths.length < PATHS.length ? "quiet" : found;
  console.log(`${state}: ${detail}`);
  if (state === "unknown") console.log("::warning::Vercel's bot check answered instead of the app, so this run can't say whether the site is up.");
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${state}\ndetail=${detail}\n`);
}

if (process.argv[1]?.endsWith("site-watch.mjs")) await main();
