import { settingGroupsFor, settingTotals } from "../../_lib/platform-settings-view";
import { staffStepUp } from "../../_lib/platform-step-up";
import { platformStaff } from "../../_lib/platform-staff";
import { PageBody, PageTitle, Panel } from "../_ui/page-title";
import { MoveAllFromVercel } from "../_ui/move-all";
import { SettingGroups } from "../_ui/setting-groups";

export const dynamic = "force-dynamic";
export const metadata = { title: "Configuration · Platform admin", robots: { index: false, follow: false } };

const STAYS_IN_VERCEL = [
  { name: "Database address and keys", why: "Needed to reach the database these settings live in." },
  { name: "Cron and webhook secrets", why: "They check that a call in really came from the scheduler, Meta, Alexa or a payment provider." },
  { name: "Supabase access token", why: "It controls the whole database project, so it isn't kept inside it." },
  { name: "The key that encrypts saved passwords", why: "The passwords are in the database, so their key isn't." },
  { name: "Build-time values (NEXT_PUBLIC_…)", why: "Built into the pages people's browsers load." },
  { name: "Security headers and log level", why: "Read on every request, before the database is." },
];

/** Feature switches, and what stays in Vercel and why. */
export default async function PlatformConfigurationPage() {
  const staff = await platformStaff("operations.read");
  if (!staff) return null; // the layout has already answered 404
  const [{ groups, storeReady }, { totals }, stepUp] = await Promise.all([settingGroupsFor(staff, "configuration"), settingTotals(staff), staffStepUp()]);

  return (
    <PageBody>
      <PageTitle title="Configuration" subtitle="Switches for whole features. A change here reaches every server within a minute, with no redeploy." />
      <Panel
        id="move-all"
        title="Move all from Vercel"
        description={
          totals.environment > 0
            ? `${totals.environment} settings still come from Vercel. One tap saves each here (never overwriting one already saved), checks it reads back the same, and lists the Vercel variables you can then delete.`
            : "Every setting Vercel had is saved here. Run it again any time: it moves only what is new."
        }
      >
        <MoveAllFromVercel canMove={staff.role === "owner" && storeReady} stillInVercel={totals.environment} />
      </Panel>
      <SettingGroups groups={groups} storeReady={storeReady} stepUp={stepUp} next="/platform-admin/configuration" />
      <Panel title="What stays in Vercel" description="Everything else is here. These few stay in Vercel on purpose.">
        <ul className="space-y-2">
          {STAYS_IN_VERCEL.map((item) => (
            <li key={item.name} className="text-sm">
              <span className="font-semibold">{item.name}</span>
              <span className="text-[var(--wh-foreground-muted)]">: {item.why}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </PageBody>
  );
}
