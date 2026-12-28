/**
 * How much of the free hosting allowance an account has used, how fast it is growing and when it would run out.
 *
 *   node scripts/hosting-usage.mjs [--scope <team>] [--warn 50] [--json]
 *
 * Reads `vercel billing usage`, so it needs a sign-in or VERCEL_TOKEN for that account. The allowance is a moving
 * window of 30 days, and an account that goes over is paused until someone acts. Exits with 1 when something needs a
 * look: over the warning line now, or at the pace of the last 3 full days within a month. The hosting service
 * sometimes refuses for a few minutes, so a failed read is tried again for up to 5 minutes. A read that still fails
 * ends with 2: no lines never means "all ok". See docs/operations.md, Usage.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const DAYS = 30;
const PACE_DAYS = 3;
const WAITS = [20_000, 40_000, 80_000, 160_000];

/** From the CLI's daily breakdown: one line per allowance, the most used first. Days are the CLI's own, oldest first, today last. */
export function readUsage(json, warn = 50) {
  if (!Array.isArray(json?.allowances) || !json.allowances.length) throw new Error("No allowances in the answer.");
  return json.allowances
    .filter((a) => a.included > 0)
    .map((a) => {
      const days = (a.periods ?? []).map((p) => p.used);
      const full = days.slice(0, -1).slice(-PACE_DAYS); // today isn't over yet
      const pace = full.length ? full.reduce((s, n) => s + n, 0) / full.length : 0;
      const perDay = Math.max(pace, days.at(-1) ?? 0);
      const percent = (a.used / a.included) * 100;
      const pacePercent = ((perDay * DAYS) / a.included) * 100;
      // Day by day: what falls out of the window goes, a day at today's pace comes in.
      let left = a.used;
      let runsOutIn = a.used >= a.included ? 0 : null;
      for (let d = 1; runsOutIn === null && d <= DAYS; d++) {
        left += perDay - (days[days.length - 1 - DAYS + d] ?? 0);
        if (left >= a.included) runsOutIn = d;
      }
      return { name: a.name, used: a.used, included: a.included, unit: a.unit, percent, perDay, pacePercent, runsOutIn, look: percent >= warn || runsOutIn !== null };
    })
    .sort((a, b) => b.percent - a.percent);
}

/**
 * Runs `read` until it works, waiting between tries; the last failure is thrown.
 * @template T
 * @param {() => T | Promise<T>} read
 * @param {number[]} waits
 * @param {(ms: number) => Promise<unknown>} wait
 */
export async function withRetries(read, waits = WAITS, wait = sleep) {
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch (error) {
      if (i >= waits.length) throw error;
      console.error(`Couldn't read the usage. Trying again in ${waits[i] / 1000} seconds.`);
      await wait(waits[i]);
    }
  }
}

const short = (n) => (n >= 1000 ? Math.round(n).toLocaleString("en-US") : String(Number(n.toPrecision(3))));

async function main() {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const scope = arg("--scope");
  const command = ["-y", "vercel@latest", "billing", "usage", "--json", "--breakdown", "daily", ...(scope ? ["--scope", scope] : [])];
  try {
    const rows = await withRetries(() => {
      const out = execFileSync("npx", command, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 20_000_000 });
      return readUsage(JSON.parse(out.slice(out.indexOf("{"))), Number(arg("--warn") ?? 50));
    });
    if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
    else
      for (const r of rows)
        console.log(`${r.look ? "LOOK" : "ok  "} ${r.name}: ${r.percent.toFixed(1)}% (${short(r.used)} of ${short(r.included)} ${r.unit}), now ${short(r.perDay)} a day${r.runsOutIn === null ? "" : r.runsOutIn ? `, runs out in about ${r.runsOutIn} days` : ", used up"}`);
    process.exitCode = rows.some((r) => r.look) ? 1 : 0;
  } catch (error) {
    console.log(`FAILED to read the usage: ${error instanceof Error ? error.message.split("\n")[0] : error}`);
    process.exitCode = 2;
  }
}

// Compared as real paths: node resolves links for import.meta.url but not for argv, so a linked folder would run nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) void main();
