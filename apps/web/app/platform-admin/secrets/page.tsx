import Link from "@wonderhome/core/ui/quiet-link";
import { notFound } from "next/navigation";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { countUnsealedSecrets } from "@wonderhome/core/security/seal-saved-secrets";
import { canSealSecrets } from "@wonderhome/core/security/sealed-secret";

import { secretGroups } from "../../_lib/platform-settings-view";
import { staffStepUp } from "../../_lib/platform-step-up";
import { platformStaff } from "../../_lib/platform-staff";
import { PageBody, PageTitle, Panel } from "../_ui/page-title";
import { SealSecrets } from "../_ui/seal-secrets";
import { SettingGroups } from "../_ui/setting-groups";

export const dynamic = "force-dynamic";
export const metadata = { title: "Secrets · Platform admin", robots: { index: false, follow: false } };

/** Every third-party key, write-only: owner only, each change confirmed with a password. */
export default async function PlatformSecretsPage() {
  const staff = await platformStaff("secrets.manage");
  if (!staff) notFound();
  const admin = adminClientFor(adminGrant.platformAdmin(staff, "count saved website passwords not yet encrypted"));
  const [{ groups, storeReady }, stepUp, unsealed] = await Promise.all([secretGroups(staff), staffStepUp(), countUnsealedSecrets(admin).catch(() => null)]);

  return (
    <PageBody>
      <PageTitle
        title="Secrets"
        subtitle="Keys for the services WonderHome uses. Each one is stored encrypted, never shown again once saved (only its last four characters), and needs your password to change."
        actions={
          <Link href="/platform-admin/configuration#move-all" className="text-sm font-medium text-[var(--wh-primary)] hover:underline">
            Move all from Vercel
          </Link>
        }
      />
      <Panel id="saved-passwords" title="Passwords families saved for other websites" description="Encrypted with a key kept in Vercel, never in the database. Nobody can read them here.">
        <SealSecrets keyReady={canSealSecrets()} left={unsealed} />
      </Panel>
      <SettingGroups
        groups={groups}
        storeReady={storeReady}
        stepUp={stepUp}
        next="/platform-admin/secrets"
        hide={["RAZORPAY_KEY_SECRET"]}
        before={{
          billing: (
            <p className="text-sm">
              The Razorpay key id and key secret are entered together, with one Save:{" "}
              <Link href="/platform-admin/integrations#razorpay" className="font-medium text-[var(--wh-primary)] hover:underline">
                Integrations → Payments → Razorpay
              </Link>
              .
            </p>
          ),
        }}
      />
    </PageBody>
  );
}
