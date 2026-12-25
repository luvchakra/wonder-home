"use server";

import { revalidatePath } from "next/cache";

import { recordAuditEvent } from "@wonderhome/core/api/audit";
import { reportError } from "@wonderhome/core/observability/error-reporter";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { sealSavedSecrets } from "@wonderhome/core/security/seal-saved-secrets";
import { canSealSecrets } from "@wonderhome/core/security/sealed-secret";

import { platformStaff } from "../_lib/platform-staff";

export type SealSecretsState = { ok: boolean | null; message: string | null };

/** "Encrypt them now" on Platform admin → Secrets (HOME-32). The owner's alone; only counts come back. */
export async function sealSavedSecretsAction(): Promise<SealSecretsState> {
  const staff = await platformStaff("secrets.manage");
  if (!staff) return { ok: false, message: "Only the owner can do this." };
  if (!canSealSecrets()) return { ok: false, message: "Nothing was changed: the encryption key isn't set in Vercel." };
  const admin = adminClientFor(adminGrant.platformAdmin(staff, "encrypt saved website passwords"));
  try {
    const { sealed, skipped } = await sealSavedSecrets(admin);
    await recordAuditEvent(admin, { householdId: null, eventType: "platform.saved_secrets_sealed", actorProfileId: staff.profileId, metadata: { sealed, skipped } });
    revalidatePath("/platform-admin/secrets");
    return skipped > 0
      ? { ok: false, message: `Encrypted ${sealed}. ${skipped} changed while this ran: press again.` }
      : { ok: true, message: sealed === 0 ? "Everything saved is already encrypted." : `Done. Encrypted ${sealed}, and checked each one opens again.` };
  } catch (error) {
    reportError({ message: error instanceof Error ? error.message : "sealSavedSecrets failed", context: { event: "seal_saved_secrets_failed" } });
    return { ok: false, message: "That stopped part way. Anything not encrypted is unchanged: press again." };
  }
}
