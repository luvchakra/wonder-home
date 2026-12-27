import Link from "@wonderhome/core/ui/quiet-link";
import { notFound } from "next/navigation";

import { BRAND_KEYS, PRODUCT_NAME, savedBrandFrom } from "@wonderhome/core/brand/identity";
import { DEFAULT_COLORS } from "@wonderhome/core/brand/palette";
import { contactEmail } from "@wonderhome/core/config/contact";
import { legalIdentity } from "@wonderhome/core/config/legal-identity";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { platformMailConfig } from "@wonderhome/core/email/mailer";
import { mayEdit, settingDefinition } from "@wonderhome/core/platform/settings/registry";
import { loadStoredSettings } from "@wonderhome/core/platform/settings/store";

import { platformStaff } from "../../_lib/platform-staff";
import { PageBody, PageTitle, Panel } from "../_ui/page-title";
import { BrandingForm } from "./branding-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Branding · Platform admin", robots: { index: false, follow: false } };

/** Where the saved name or logo can't reach, because another company's page holds it. */
const ELSEWHERE = [
  { name: "WhatsApp", why: "The sender's name and picture, and the words of the approved reminder template, are set in Meta's WhatsApp Manager." },
  { name: "Google sign-in", why: "The name Google shows while someone signs in is set on Google's consent screen." },
  { name: "Alexa", why: "What people say to open the skill, and its name and icon, are set in Amazon's developer console." },
  { name: "Razorpay", why: "The business name on receipts and bank statements is set in the Razorpay dashboard." },
  { name: "Web and email addresses", why: "The site's address and the mailbox emails come from are not names, so they stay as they are." },
  { name: "Already installed apps", why: "A phone keeps the name and icon it installed. Android usually updates them after a while; on an iPhone, remove the app and add it again." },
];

/** The app's name, logo, colours and words, all in one place (owner, 2026-12-25). */
export default async function BrandingPage() {
  const staff = await platformStaff("settings.manage");
  if (!staff) notFound();
  const saved = savedBrandFrom(await loadStoredSettings(adminClientFor(adminGrant.platformAdmin(staff, "show the branding"))).catch(() => ({})));
  const legal = legalIdentity();
  const related = [
    { label: "Email sender", value: platformMailConfig()?.from ?? "Not set up", href: "/platform-admin/integrations#setting-WONDERHOME_SMTP_FROM" },
    { label: "Public contact email", value: contactEmail() ?? "Not set", href: "/platform-admin/integrations#setting-WONDERHOME_CONTACT_EMAIL" },
    { label: "Legal name", value: legal.name, href: "/platform-admin/configuration#setting-WONDERHOME_LEGAL_NAME" },
    { label: "Legal address", value: legal.address ?? "Not set", href: "/platform-admin/configuration#setting-WONDERHOME_LEGAL_ADDRESS" },
  ];

  return (
    <PageBody>
      <PageTitle title="Branding" subtitle="The app's name, logo, colours and words. Save once and every screen, email, message and icon follows within a minute." />
      <BrandingForm
        saved={{ ...saved, name: saved.name ?? PRODUCT_NAME, ...Object.fromEntries((Object.keys(DEFAULT_COLORS) as (keyof typeof DEFAULT_COLORS)[]).map((key) => [key, saved[key] ?? DEFAULT_COLORS[key]])) }}
        changed={Object.keys(saved).length > 0}
        canEdit={mayEdit(settingDefinition(BRAND_KEYS.name)!, staff.role)}
      />
      <Panel title="Also part of the brand" description="Kept with the settings they belong to.">
        <ul className="divide-y divide-[var(--wh-border)]">
          {related.map((item) => (
            <li key={item.label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="font-semibold">{item.label}</span>
                <span className="break-words text-[var(--wh-foreground-muted)]">: {item.value}</span>
              </span>
              <Link href={item.href} className="inline-flex min-h-11 items-center font-medium text-[var(--wh-primary)]">Change</Link>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Set outside this app" description="These don't follow the branding above; change them where they are kept.">
        <ul className="space-y-2">
          {ELSEWHERE.map((item) => (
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
