import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { JOB_STEPS, type JobStep } from "./heartbeat";
import { JOBS } from "./runner";

const MIGRATIONS = path.resolve(__dirname, "../../../../supabase/migrations");

/** The newest migration that writes the function: a later one replaces it. */
function stepsInDatabase(): [string, string, number][] {
  const file = readdirSync(MIGRATIONS).sort().filter((name) => readFileSync(path.join(MIGRATIONS, name), "utf8").includes("function wh.hosting_tick_needed(")).at(-1)!;
  return [...readFileSync(path.join(MIGRATIONS, file), "utf8").matchAll(/\('([a-z-]+)', '([a-z.-]+)', (\d+)\)/g)].map((m) => [m[1]!, m[2]!, Number(m[3])]);
}

describe("the database calls the site only when the site would act (wh.hosting_tick_needed)", () => {
  it("knows the same steps, each with the same minutes, as the site", () => {
    const expected = [
      ...[...JOBS.delivery, ...JOBS.clock].map((step: JobStep) => ["dispatch", step, JOB_STEPS[step].staleAfterMinutes]),
      ["calendar-sync", "calendar-sync", JOB_STEPS["calendar-sync"].staleAfterMinutes],
    ];
    expect(stepsInDatabase().sort()).toEqual(expected.sort());
  });
});
