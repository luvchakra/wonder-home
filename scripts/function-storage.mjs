/**
 * About how much of the free 10 GB for function storage an account's kept versions take, by project.
 *
 *   node scripts/function-storage.mjs <teamId> [--warn 50]
 *
 * An estimate: Vercel shows the real figure only on its dashboard (Usage, Deployment Storage, Functions Storage), and
 * neither its usage report nor its API gives it. Vercel stores every function of every kept version, in each region it
 * runs in, so this multiplies the versions kept by the larger of the newest and the oldest one. It only reads. Exits with
 * 1 from the warning line on. First written for Wonder Creator.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ALLOWANCE = 10 * 1024 ** 3;

/** One version's stored bytes: many addresses share a function, and a function in eight regions is stored eight times. */
export function storedBytes(builds) {
  const functions = new Map();
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.lambda?.functionName) functions.set(node.lambda.functionName, (node.size ?? 0) * Math.max(1, node.lambda.deployedTo?.length ?? 1));
    for (const child of Object.values(node)) visit(child);
  };
  visit(builds);
  return [...functions.values()].reduce((sum, n) => sum + n, 0);
}

/** Vercel often refuses a request and answers the same one a little later. */
async function read(path) {
  for (let turn = 1; ; turn++) {
    const res = await fetch(`https://api.vercel.com${path}`, { headers: process.env.VERCEL_TOKEN ? { authorization: `Bearer ${process.env.VERCEL_TOKEN}` } : {}, signal: AbortSignal.timeout(30_000) });
    if (res.ok) return res.json();
    if (turn === 7) throw new Error(`Vercel answered ${res.status} for ${path.split("?")[0]}`);
    await new Promise((r) => setTimeout(r, turn * 8000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const team = process.argv[2];
  if (!team?.startsWith("team_")) throw new Error("Give the team's id: node scripts/function-storage.mjs team_...");
  const warn = Number(process.argv.includes("--warn") ? process.argv[process.argv.indexOf("--warn") + 1] : 50);
  const { projects } = await read(`/v9/projects?teamId=${team}&limit=100`);
  const rows = [];
  for (const project of projects) {
    const deployments = [];
    for (let until = ""; ; ) {
      const page = await read(`/v6/deployments?teamId=${team}&projectId=${project.id}&limit=100&state=READY${until}`);
      deployments.push(...page.deployments);
      if (!page.pagination?.next || !page.deployments.length) break;
      until = `&until=${page.pagination.next}`;
    }
    const ends = [...new Set([deployments[0]?.uid, deployments.at(-1)?.uid].filter(Boolean))];
    let each = 0;
    for (const id of ends) each = Math.max(each, storedBytes(await read(`/v11/deployments/${id}/builds?teamId=${team}`)));
    rows.push({ name: project.name, kept: deployments.length, each, total: each * deployments.length });
  }
  const mb = (n) => `${Math.round(n / 1024 ** 2)} MB`;
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  const percent = (total / ALLOWANCE) * 100;
  console.log(`${percent >= warn ? "LOOK" : "ok  "} Function storage, estimated: ${percent.toFixed(0)}% (at most ${mb(total)} of 10 GB)`);
  for (const r of rows.sort((a, b) => b.total - a.total)) console.log(`     ${r.name}: ${r.kept} versions kept, up to ${mb(r.each)} each`);
  process.exitCode = percent >= warn ? 1 : 0;
}
