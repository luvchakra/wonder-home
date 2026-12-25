import type { SupabaseClient } from "@supabase/supabase-js";

import { assertCanSealSecrets, isSealed, openSecret, sealSecret, sealedOwner } from "./sealed-secret";

/**
 * The passwords and website sessions saved before the app encrypted them
 * (HOME-32): how many are left, and replacing each with its encrypted self.
 *
 * Service role only (Platform admin → Secrets, the owner's button). Values stay
 * in this process: only counts come back. Each encrypted value is opened again
 * and compared before it is written, and a row is replaced only if nobody
 * changed it meanwhile (matched on `updated_at`, never on the password, which
 * would put it in a request address).
 */
type Row = Record<string, unknown>;

/** Few by nature (one per connected site); the bound keeps a run short, and a second press does the rest. */
const LIMIT = 500;

function sealed(value: string, owner: string): string {
  const next = sealSecret(value, owner);
  if (openSecret(next, owner) !== value) throw new Error("sealSavedSecrets failed: an encrypted value did not open to the same one");
  return next;
}

async function rowsOf(admin: SupabaseClient, table: string, columns: string): Promise<Row[]> {
  const { data, error } = await admin.from(table).select(columns).order("updated_at", { ascending: true }).limit(LIMIT);
  if (error) throw new Error(`sealSavedSecrets read ${table} failed: ${error.code ?? "unknown"}`);
  return (data as unknown as Row[] | null) ?? [];
}

type Unsealed = { table: string; idColumn: string; id: string; updatedAt: string; column: string; seal: () => unknown };

async function unsealedRows(admin: SupabaseClient): Promise<Unsealed[]> {
  const [portals, connections, sessions] = await Promise.all([
    rowsOf(admin, "school_portal_credentials", "integration_id, password, updated_at"),
    rowsOf(admin, "connection_secrets", "connection_id, secret, updated_at"),
    rowsOf(admin, "portal_sessions", "id, integration_id, connection_id, session, updated_at"),
  ]);
  const found: Unsealed[] = [];
  for (const row of portals) {
    const id = row.integration_id as string;
    const password = row.password as string;
    if (isSealed(password)) continue;
    found.push({ table: "school_portal_credentials", idColumn: "integration_id", id, updatedAt: row.updated_at as string, column: "password", seal: () => sealed(password, sealedOwner.schoolPortal(id)) });
  }
  for (const row of connections) {
    const id = row.connection_id as string;
    const secret = (row.secret as Record<string, string> | null) ?? {};
    if (Object.values(secret).every(isSealed)) continue;
    found.push({
      table: "connection_secrets",
      idColumn: "connection_id",
      id,
      updatedAt: row.updated_at as string,
      column: "secret",
      seal: () => Object.fromEntries(Object.entries(secret).map(([key, value]) => [key, isSealed(value) ? value : sealed(value, sealedOwner.connection(id, key))])),
    });
  }
  for (const row of sessions) {
    const session = row.session as string | null;
    if (!session || isSealed(session)) continue;
    const owner = sealedOwner.portalSession((row.integration_id ?? row.connection_id) as string);
    found.push({ table: "portal_sessions", idColumn: "id", id: row.id as string, updatedAt: row.updated_at as string, column: "session", seal: () => sealed(session, owner) });
  }
  return found;
}

/** How many saved sign-ins the app has not encrypted yet. */
export async function countUnsealedSecrets(admin: SupabaseClient): Promise<number> {
  return (await unsealedRows(admin)).length;
}

/** Encrypt every one still in the clear. `skipped` were changed while this ran; press again. */
export async function sealSavedSecrets(admin: SupabaseClient): Promise<{ sealed: number; skipped: number }> {
  assertCanSealSecrets();
  const result = { sealed: 0, skipped: 0 };
  for (const row of await unsealedRows(admin)) {
    const { data, error } = await admin
      .from(row.table)
      .update({ [row.column]: row.seal() })
      .eq(row.idColumn, row.id)
      .eq("updated_at", row.updatedAt)
      .select(row.idColumn);
    if (error) throw new Error(`sealSavedSecrets write ${row.table} failed: ${error.code ?? "unknown"}`);
    if ((data ?? []).length === 1) result.sealed += 1;
    else result.skipped += 1;
  }
  return result;
}
