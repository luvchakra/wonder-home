/**
 * How much of the free hosting allowance an account has used, how fast it is growing and when it would run out.
 *
 *   node scripts/hosting-usage.mjs --scope wonder-home-team [--warn 50] [--json]
 *
 * Reads `vercel billing usage`, so it needs a sign-in or VERCEL_TOKEN for that account. The allowance is a moving
 * window of 30 days, and an account that goes over is paused until someone acts. Exits with 1 when something needs a
 * look: over the warning line now, or at the pace of the last 3 full days within a month. See docs/vercel-usage.md.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const DAYS = 30;
const PACE_DAYS = 3;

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

const short = (n) => (n >= 1000 ? Math.round(n).toLocaleString("en-US") : String(Number(n.toPrecision(3))));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const scope = arg("--scope");
  const out = execFileSync("npx", ["-y", "vercel@latest", "billing", "usage", "--json", "--breakdown", "daily", ...(scope ? ["--scope", scope] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 20_000_000 });
  const rows = readUsage(JSON.parse(out.slice(out.indexOf("{"))), Number(arg("--warn") ?? 50));
  if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
  else
    for (const r of rows)
      console.log(`${r.look ? "LOOK" : "ok  "} ${r.name}: ${r.percent.toFixed(1)}% (${short(r.used)} of ${short(r.included)} ${r.unit}), now ${short(r.perDay)} a day${r.runsOutIn === null ? "" : r.runsOutIn ? `, runs out in about ${r.runsOutIn} days` : ", used up"}`);
  process.exitCode = rows.some((r) => r.look) ? 1 : 0;
}
