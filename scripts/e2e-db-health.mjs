#!/usr/bin/env node
/**
 * Records how the test project's database is doing while the nightly E2E
 * suite runs (docs/CI.md), so a slow night names its cause instead of leaving
 * a list of time-outs to guess from.
 *
 *   node scripts/e2e-db-health.mjs watch <samples.jsonl>    one sample every 15 s until stopped
 *   node scripts/e2e-db-health.mjs report <samples.jsonl>   Markdown on stdout and $GITHUB_STEP_SUMMARY
 *
 * A sample is the time one small read takes from here (the network included),
 * and the machine's CPU counters from Supabase's own metrics endpoint. Of those, "steal" is
 * the one to look for: time the database wanted the processor and the host
 * gave it to someone else, or held it back because a small shared machine had
 * used up its allowance. No test, query or index can win that time back.
 *
 * It only reads, never fails the run, and never prints the key.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const EVERY_MS = 15_000;
const TIMEOUT_MS = 30_000;

/** Seconds of CPU per mode, summed over the processors, from a Prometheus text page. */
export function cpuSeconds(text) {
  const modes = {};
  for (const line of text.split("\n")) {
    if (!line.startsWith("node_cpu_seconds_total{")) continue;
    const mode = /mode="([a-z]+)"/.exec(line)?.[1];
    const value = Number(line.slice(line.lastIndexOf("}") + 1).trim().split(/\s+/)[0]);
    if (mode && Number.isFinite(value)) modes[mode] = (modes[mode] ?? 0) + value;
  }
  return Object.keys(modes).length ? modes : null;
}

/** Share of the time between two counter readings spent in each mode, in percent. */
export function cpuShare(before, after) {
  const spent = Object.fromEntries(Object.keys(after).map((mode) => [mode, Math.max(0, after[mode] - (before[mode] ?? 0))]));
  const total = Object.values(spent).reduce((sum, value) => sum + value, 0);
  if (!total) return null;
  const percent = (value) => Math.round((100 * value) / total);
  const idle = spent.idle ?? 0;
  const iowait = spent.iowait ?? 0;
  const steal = spent.steal ?? 0;
  return { working: percent(total - idle - iowait - steal), steal: percent(steal), iowait: percent(iowait), idle: percent(idle) };
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** The run in two-minute rows, from the samples. */
export function rows(samples, minutes = 2) {
  if (!samples.length) return [];
  const start = Date.parse(samples[0].at);
  const groups = new Map();
  for (const sample of samples) {
    const slot = Math.floor((Date.parse(sample.at) - start) / (minutes * 60_000));
    groups.set(slot, [...(groups.get(slot) ?? []), sample]);
  }
  let previous = null;
  return [...groups].map(([slot, group]) => {
    const counted = group.filter((sample) => sample.cpu);
    const first = previous ?? counted[0];
    const last = counted.at(-1);
    if (last) previous = last;
    const reads = group.map((sample) => sample.readMs);
    return { minute: slot * minutes, readMs: median(reads), worstMs: Math.max(...reads), cpu: first && last && first !== last ? cpuShare(first.cpu, last.cpu) : null };
  });
}

export function markdown(samples) {
  const lines = ["### Test database during the run", ""];
  if (!samples.length) return [...lines, "No samples were taken."].join("\n");
  lines.push("| Minute | Small read, median | Worst | CPU working | CPU held back (steal) | Waiting for disk | Idle |", "|---|---|---|---|---|---|---|");
  for (const row of rows(samples)) {
    const cpu = row.cpu ? [row.cpu.working, row.cpu.steal, row.cpu.iowait, row.cpu.idle].map((value) => `${value}%`) : ["?", "?", "?", "?"];
    lines.push(`| ${row.minute} | ${row.readMs} ms | ${row.worstMs} ms | ${cpu.join(" | ")} |`);
  }
  return lines.join("\n");
}

async function sample(url, key) {
  const taken = { at: new Date().toISOString(), readMs: 0 };
  const started = Date.now();
  try {
    const read = await fetch(`${url}/rest/v1/households?select=id&limit=1`, { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    await read.arrayBuffer();
    taken.readStatus = read.status;
  } catch (error) {
    taken.readStatus = error.name;
  }
  taken.readMs = Date.now() - started;
  try {
    const metrics = await fetch(`${url}/customer/v1/privileged/metrics`, {
      headers: { authorization: `Basic ${Buffer.from(`service_role:${key}`).toString("base64")}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    taken.metricsStatus = metrics.status;
    if (metrics.ok) taken.cpu = cpuSeconds(await metrics.text());
  } catch (error) {
    taken.metricsStatus = error.name;
  }
  return taken;
}

async function main([command, file]) {
  if (!file || !["watch", "report"].includes(command)) {
    console.error("usage: e2e-db-health.mjs watch|report <samples.jsonl>");
    process.exitCode = 2;
    return;
  }
  if (command === "report") {
    const samples = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    const text = markdown(samples);
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
    return;
  }
  const { E2E_SUPABASE_URL: url, E2E_SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url || !key) {
    console.log("e2e-db-health: no test project configured; nothing to watch");
    return;
  }
  for (;;) {
    appendFileSync(file, `${JSON.stringify(await sample(url, key))}\n`);
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}
