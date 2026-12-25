import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { ApiError } from "../api/errors";
import { log } from "../observability/logger";

/**
 * Passwords a household gives WonderHome for another website, encrypted by the
 * app before they reach the database (HOME-32).
 *
 * The key is the deployment variable `CONNECTION_SECRETS_KEY` and is never kept
 * in the database: that is the point, so a copy of the database alone gives
 * nobody a password. AES-256-GCM, with the row the value belongs to bound in as
 * associated data, so one household's sealed password can't be moved onto
 * another row and opened there.
 *
 * Saving without a key is refused, never done in the clear. A value saved
 * before this existed is not sealed and still opens as it is, until
 * `sealSavedSecrets` replaces it (Platform admin → Secrets).
 */
export const SEALING_KEY_VARIABLE = "CONNECTION_SECRETS_KEY";

const PREFIX = "enc:v1:";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

type Env = Readonly<Record<string, string | undefined>>;

function sealingKey(env: Env): Buffer | null {
  const raw = env[SEALING_KEY_VARIABLE]?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64url");
  return key.length === KEY_BYTES ? key : null;
}

/** Whether this deployment has a usable key. */
export function canSealSecrets(env: Env = process.env): boolean {
  return sealingKey(env) !== null;
}

/** Refuse before anything is written, so a missing key never leaves half a connection behind. */
export function assertCanSealSecrets(env: Env = process.env): void {
  if (canSealSecrets(env)) return;
  log.error("connection secrets key missing or malformed", { event: "sealing_key_missing", allow: ["event"] });
  throw ApiError.conflict("WonderHome can't store that password safely just now, so nothing was saved.");
}

export function isSealed(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** `owner` names the row and field the value belongs to; opening needs the same one. */
export function sealSecret(plain: string, owner: string, env: Env = process.env): string {
  assertCanSealSecrets(env);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", sealingKey(env)!, iv);
  cipher.setAAD(Buffer.from(owner, "utf8"));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** The value itself. One saved before sealing existed comes back as it is. Never put the result in a log or an error. */
export function openSecret(value: string, owner: string, env: Env = process.env): string {
  if (!isSealed(value)) return value;
  const key = sealingKey(env);
  if (!key) throw new Error(`openSecret failed: ${SEALING_KEY_VARIABLE} is not set`);
  const packed = Buffer.from(value.slice(PREFIX.length), "base64url");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, packed.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(owner, "utf8"));
    decipher.setAuthTag(packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(packed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("openSecret failed: wrong key or damaged value");
  }
}

/** Who a sealed value belongs to, one spelling each, shared by the writer, the reader and the re-save. */
export const sealedOwner = {
  schoolPortal: (integrationId: string) => `school_portal_credentials:${integrationId}:password`,
  connection: (connectionId: string, param: string) => `connection_secrets:${connectionId}:${param}`,
  portalSession: (id: string) => `portal_sessions:${id}:session`,
} as const;
