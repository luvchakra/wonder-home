import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Deletes the homes and accounts a spec made, and says when it could not.
 *
 * Deleting a home cascades through about 200 tables. On a slow night it
 * passed the database's 8 s limit per statement and failed; the specs never
 * looked at the error, so 113 homes stayed behind in wonderhome-test between
 * 6 and 24 December 2026. A cancelled delete leaves nothing half done, so it
 * is tried again. What still will not go is a warning, not a failed test: the
 * test has already said what it had to, and scripts/e2e-cleanup.mjs reports it.
 *
 * Homes go first: an account's deletion only unlinks its home.
 */
export async function cleanUp(admin: SupabaseClient, made: { homes?: (string | undefined)[]; users?: (string | undefined)[] }): Promise<void> {
  const present = (ids: (string | undefined)[] = []) => ids.filter((id): id is string => Boolean(id));
  for (const id of present(made.homes)) {
    await untilDone(`home ${id}`, async () => (await admin.from("households").delete().eq("id", id)).error);
  }
  for (const id of present(made.users)) {
    await untilDone(`account ${id}`, async () => {
      const { error } = await admin.auth.admin.deleteUser(id);
      // An attempt that timed out on our side may still have finished on theirs.
      return error?.status === 404 ? null : error;
    });
  }
}

const ATTEMPTS = 3;

async function untilDone(what: string, attempt: () => Promise<{ message: string } | null>): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    const error = await attempt();
    if (!error) return;
    if (tried === ATTEMPTS) {
      console.warn(`e2e clean-up: ${what} was not deleted after ${ATTEMPTS} attempts: ${error.message}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, tried * 2_000));
  }
}
