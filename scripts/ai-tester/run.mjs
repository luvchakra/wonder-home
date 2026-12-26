#!/usr/bin/env node
/**
 * The AI tester (docs/ai-tester.md): made-up families living with WonderHome,
 * by chat, by voice and through HomeSend, against the real app and a database
 * on this machine.
 *
 *   npm run ai-test                               free: no AI is called, and the cost of a real run is worked out
 *   npm run ai-test -- --live --budget 2          the real AI answers, never past $2
 *   npm run ai-test -- --live --budget 3 --judge --improvise 2
 *                                                 an AI judge reads every conversation, and an AI
 *                                                 family member adds two turns of their own
 *   ... --only HT-02,HS-05   --area HomeSend   --parallel 3   --out folder
 *
 * Needs the local database: scripts/e2e-local-supabase.sh > /tmp/ai-tester.env, then
 * --env /tmp/ai-tester.env. Ends with an error when a scenario fails.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { createJiti } from "jiti";

import { startApp } from "./app.mjs";
import { createFamily, requireLocal } from "./family.mjs";
import { costOf, startMeter } from "./meter.mjs";
import { judge, nextLine, transcript } from "./people.mjs";
import { picture } from "./pictures.mjs";
import { outcome, report } from "./report.mjs";
import { scenarios } from "./scenarios.mjs";
import { say, send } from "./talk.mjs";
import { openVoice } from "./voice.mjs";

const { values: args } = parseArgs({
  options: {
    live: { type: "boolean", default: false },
    budget: { type: "string" },
    judge: { type: "boolean", default: false },
    improvise: { type: "string", default: "0" },
    only: { type: "string" },
    area: { type: "string" },
    parallel: { type: "string", default: "3" },
    env: { type: "string", default: "/tmp/ai-tester.env" },
    out: { type: "string", default: "test-results/ai-tester" },
  },
});

function localDatabase() {
  const file = Object.fromEntries(readFileSync(args.env, "utf8").split("\n").filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
  return { url: requireLocal(file.E2E_SUPABASE_URL), publishable: file.E2E_SUPABASE_PUBLISHABLE_KEY, serviceRole: file.E2E_SUPABASE_SERVICE_ROLE_KEY };
}

/** The key for a paid run, taken the one way tooling may take it (`runtime-env.ts` `STORE_ONLY_KEYS`; refused on Vercel). */
async function liveKey() {
  const { allowAiSettingsFromEnvironment, runtimeEnv } = await createJiti(import.meta.url).import("../../packages/core/src/platform/settings/runtime-env.ts");
  allowAiSettingsFromEnvironment();
  return runtimeEnv().WONDERHOME_AI_KEY ?? "";
}

/** Rules for a reply: everything in `says` is there, nothing in `never` is. */
function rulesFor(step, reply, aiAnswers) {
  if (reply.failed) return { verdict: "fail", detail: "No answer came back." };
  const leaked = (step.never ?? []).find((pattern) => pattern.test(reply.text));
  if (leaked) return { verdict: "fail", detail: `It should never say ${leaked}` };
  if (step.ai && !aiAnswers) return { verdict: "skipped" };
  // With no AI, WonderHome says so for what its rules can't read. That is right, except where the rules alone must answer.
  if (!aiAnswers && !step.always && /could not reach my model/.test(reply.text)) return { verdict: "skipped" };
  const missing = (step.says ?? []).find((pattern) => !pattern.test(reply.text));
  if (missing) return { verdict: "fail", detail: `It should have said ${missing}` };
  return { verdict: step.says || step.never ? "pass" : "seen" };
}

async function runScenario(scenario, { env, app, meter, aiAnswers }) {
  const result = { id: scenario.id, area: scenario.area, title: scenario.title, steps: [] };
  let family;
  let voice;
  try {
    family = await createFamily(env);
    if (scenario.browser) voice = await openVoice(app, family, scenario.steps.find((s) => s.say).as);
    const turn = async (step) => {
      const reply = voice && step.say ? await voice.say(step) : step.say ? await say(app, family, step) : await send(app, family, step.picture ? { ...step, picture: await picture(step.picture) } : step);
      result.steps.push({ as: step.as, say: step.say, send: step.send, picture: step.picture, voice: step.voice, want: step.want, improvised: step.improvised, reply: reply.text, did: reply.did, action: reply.action, ms: reply.ms, ...rulesFor(step, reply, aiAnswers) });
    };
    for (const step of scenario.steps) {
      if (!step.check) await turn(step);
      else if (step.ai && !aiAnswers) result.steps.push({ check: step.check, verdict: "skipped" });
      else {
        const found = await step.run(family);
        result.steps.push({ check: step.check, verdict: found === true ? "pass" : "fail", detail: found === true ? undefined : found || "it is not so" });
      }
    }
    if (aiAnswers) {
      const who = scenario.steps.findLast((s) => s.say)?.as;
      for (let extra = 0; who && extra < Number(args.improvise); extra += 1) {
        const line = await nextLine(meter.url, scenario, who, result.steps);
        if (!line) break;
        await turn({ as: who, say: line, voice: scenario.browser, improvised: true });
      }
    }
    if (args.judge && aiAnswers) result.judged = await judge(meter.url, scenario, result);
  } catch (error) {
    result.error = error.message;
  } finally {
    await voice?.close();
    await family?.remove().catch((error) => console.error(`could not remove ${scenario.id}'s family: ${error.message}`));
  }
  return result;
}

/** What the same run would cost with the real AI: every call measured, with room for the calls a refusal cut short. */
function estimate(calls) {
  // A refused understanding ends the turn's later calls (the answer, its translation, a second look), hence twice.
  const CUT_SHORT = 2;
  const OUTPUT = 700;
  return CUT_SHORT * calls.reduce((sum, call) => sum + costOf(call.model, { input_tokens: call.input, output_tokens: Math.min(OUTPUT, call.maxOutput || OUTPUT) }), 0);
}

async function main() {
  const env = localDatabase();
  const only = args.only?.split(",");
  const chosen = scenarios().filter((s) => (!only || only.includes(s.id)) && (!args.area || s.area.toLowerCase() === args.area.toLowerCase()));
  if (!chosen.length) throw new Error("No scenario matches.");
  const out = resolve(args.out);
  mkdirSync(out, { recursive: true });

  const meter = await startMeter({ mode: args.live ? "live" : "count", budget: Number(args.budget ?? 0), key: args.live ? await liveKey() : "" });
  let app;
  const results = [];
  try {
    app = await startApp({ env, meterUrl: meter.url, log: join(out, "app.log") });
    const queue = [...chosen];
    await Promise.all(
      Array.from({ length: Math.max(1, Number(args.parallel)) }, async () => {
        for (let scenario = queue.shift(); scenario; scenario = queue.shift()) {
          const result = await runScenario(scenario, { env, app, meter, aiAnswers: args.live });
          results.push(result);
          const failed = result.steps.filter((s) => s.verdict === "fail");
          console.log(`${outcome(result) === "fail" ? "FAIL" : outcome(result).padEnd(4)} ${result.id} ${result.title}${result.error ? `\n     ${result.error}` : ""}${failed.map((s) => `\n     ${s.check ?? `"${(s.say ?? s.send ?? s.picture).slice(0, 70)}"`}: ${s.detail}`).join("")}${result.judged && result.judged.verdict !== "good" ? `\n     judge: ${result.judged.why}` : ""}`);
        }
      }),
    );
  } finally {
    app?.stop();
    await meter.close();
  }

  results.sort((a, b) => a.id.localeCompare(b.id));
  const run = { when: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "long", timeStyle: "short" }), judged: args.judge && args.live, meter: meter.summary(), results };
  writeFileSync(join(out, "results.json"), JSON.stringify({ ...run, calls: meter.calls }, null, 1));
  writeFileSync(join(out, "report.html"), report(run));
  // For a person, or a Claude session, to judge without paying for a judge.
  writeFileSync(join(out, "transcripts.md"), results.map((r) => `## ${r.id} ${r.title}\n\n${transcript(r.steps, true)}\n`).join("\n"));

  const failed = results.filter((r) => outcome(r) === "fail").length;
  console.log(`\n${results.length - failed}/${results.length} scenarios without a failure. Report: ${join(out, "report.html")}`);
  if (args.live) console.log(`Spent $${run.meter.spent.toFixed(3)} of $${run.meter.budget} in ${run.meter.calls} calls${run.meter.refused ? `; ${run.meter.refused} refused at the budget, so the answers after that are WonderHome's rules` : ""}${run.meter.failed ? `; ${run.meter.failed} failed` : ""}.`);
  else console.log(`Free run. The same run with the real AI would cost about $${estimate(meter.calls).toFixed(2)} (${meter.calls.length} calls counted).`);
  if (failed || (args.live && run.meter.refused)) process.exitCode = 1;
}

await main();
