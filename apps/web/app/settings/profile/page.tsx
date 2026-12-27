import { Bell, ChevronRight, KeyRound, Languages, LogOut, MapPin, ShieldCheck, UserRound } from "lucide-react";
import Link from "@wonderhome/core/ui/quiet-link";
import type { ComponentType } from "react";

import { getVerifiedUser } from "@wonderhome/core/db/server";
import { languageInfo } from "@wonderhome/core/i18n/locales";
import { regionName } from "@wonderhome/core/i18n/options";
import { listMembers, WORK_ARRANGEMENTS } from "@wonderhome/core/identity/households";
import { loadWorkPlace } from "@wonderhome/core/household/work-place";
import { contactLinks, phoneForEditing, readMemberContacts } from "@wonderhome/core/identity/member-contact";
import { formatPhone } from "@wonderhome/core/identity/member-phone";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Avatar } from "@wonderhome/core/ui/avatar";
import { Button } from "@wonderhome/core/ui/button";
import { Card } from "@wonderhome/core/ui/card";
import { CollapsibleSection } from "@wonderhome/core/ui/collapsible-section";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { PrivacyNote } from "@wonderhome/core/ui/privacy-note";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";

import { signOut } from "../../(auth)/actions";
import { MemberAvatarControl } from "../../_components/member-avatar-control";
import { MemberProfileForm } from "../../_components/member-profile-form";
import { officeField } from "../../_lib/office-field";
import { requireSession, roleWords } from "../../_lib/session";
import { OpenOnHash } from "../../_components/open-on-hash";

export const metadata = { title: "Profile" };
export const dynamic = "force-dynamic";

type PreferenceRow = { channel: string; enabled: boolean; quiet_from: number | null; quiet_until: number | null };
type Row = { icon: ComponentType<{ className?: string }>; tone: IconTone; title: string; meta: string; href: string };

/** The rows inside a profile fold: each opens the one place that setting is edited (rule 23). */
function SettingsRows({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <ul className="divide-y divide-[var(--wh-border)]">
      {rows.map((row) => (
        <li key={row.href}>
          <Link href={row.href} className="flex min-h-14 items-center gap-3 rounded-[var(--wh-radius-sm)] px-2 py-2 hover:bg-[var(--wh-surface-muted)]">
            <IconTile icon={row.icon} tone={row.tone} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{row.title}</span>
              <span className="block text-xs text-[var(--wh-foreground-subtle)]">{row.meta}</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-[var(--wh-foreground-subtle)] rtl:rotate-180" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Profile: everything personal to the signed-in person (the owner's 2026-10-29
 * split). Their identity — name, nickname, date of birth, gender, photo and
 * work — and the preferences that are theirs alone: language & region, how they
 * are notified, their privacy and data rights, and whether they share their
 * location. The app and the household are configured in Settings
 * (`/settings`) instead, so each setting still has exactly one editor
 * (design rule 23). Its door is the avatar menu; Settings' is the sidebar.
 *
 * Laid out as a short stack of collapsible chevron cards (the owner, 2026-10-29),
 * ordered most-personal first: "You" (the identity card, open), then
 * "Preferences" (Language & Region, Notifications) and "Privacy" (Privacy &
 * security, Location sharing), each folded closed, then the account:
 * Change password and Log out.
 */
export default async function ProfilePage() {
  const session = await requireSession("/settings/profile");
  const { supabase, membership, view, viewer, secondary } = session;
  const householdId = membership.household.id;
  const [user, { data: preferenceRows }, members, myOffice, mySharing, contacts] = await Promise.all([
    getVerifiedUser(),
    supabase.from("notification_preferences").select("channel, enabled, quiet_from, quiet_until").eq("member_id", membership.memberId),
    listMembers(supabase, householdId, membership.household.ownerMemberId).catch(() => []),
    // Their own picked office (HomePlaces 24-005), edited here like the rest of their profile.
    loadWorkPlace(supabase, householdId, membership.memberId).catch(() => null),
    // Whether they share where they are (their own row; RLS lets every member read who shares).
    supabase.from("member_location_sharing").select("enabled").eq("member_id", membership.memberId).maybeSingle().then((result) => Boolean((result.data as { enabled?: boolean } | null)?.enabled), () => false),
    // Their contact email and phone (how the family reaches them); null until the database keeps them, which hides the fields.
    readMemberContacts(supabase, householdId).catch(() => null),
  ]);
  const myContact = contacts ? (contacts.get(membership.memberId) ?? null) : undefined;
  const myLinks = contactLinks(myContact);
  const me = members.find((member) => member.id === membership.memberId) ?? null;
  const preferences = (preferenceRows as PreferenceRow[] | null) ?? [];
  const inApp = preferences.find((p) => p.channel === "in_app");
  const { t, preferences: localePreferences } = session.locale;

  const personal: Row[] = [
    // Language, region, currency, time and units (story 22-002) — first,
    // because it changes how every other screen reads.
    {
      icon: Languages,
      tone: "primary",
      title: t("settings.languageRegion"),
      meta: `${languageInfo(localePreferences.language).nativeName} · ${regionName(localePreferences.region, localePreferences.language)} · ${localePreferences.currency} · ${membership.household.timezone}`,
      href: "/settings/language-region",
    },
    {
      icon: Bell,
      tone: "attention",
      title: t("settingsPage.notifications.title"),
      meta:
        inApp?.quiet_from !== null && inApp?.quiet_from !== undefined
          ? t("settingsHome.notifications.quiet", { from: inApp.quiet_from, until: inApp.quiet_until ?? "" })
          : t("settingsHome.notifications.meta"),
      href: "/settings/notifications",
    },
  ];
  const privacy: Row[] = [
    { icon: ShieldCheck, tone: "primary", title: t("settingsHome.privacy.title"), meta: t("settingsHome.privacy.meta"), href: "/settings/privacy" },
    { icon: MapPin, tone: "people", title: t("location.title"), meta: mySharing ? t("location.meta.on") : t("location.meta.off"), href: "/settings/location" },
  ];

  return (
    <AppShell active="more" viewer={viewer} secondary={secondary} pathname="/settings/profile" back={{ href: "/more", label: t("common.back") }} title={t("nav.item.profile")}>
      <div className="space-y-4">
        <OpenOnHash />
        <header className="wh-rise hidden lg:block">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("nav.item.profile")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("profileHome.lede")}</p>
        </header>

        <CollapsibleSection id="profile" icon={UserRound} tone="people" title={t("profileHome.group.you")} intro={`${roleWords(view.roleLabel, t)} · ${view.householdName}`} defaultOpen>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold tracking-tight">{view.displayName}</p>
              <p className="text-sm text-[var(--wh-foreground-muted)]">{roleWords(view.roleLabel, t)} · {view.householdName}</p>
              <p className="text-xs break-all text-[var(--wh-foreground-subtle)]">{user?.email}</p>
              {myContact?.email || myContact?.phone ? (
                <dl className="mt-2 space-y-0.5 text-sm">
                  {myContact.email && myLinks.mail ? (
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <dt className="text-xs font-medium tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{t("memberInvite.factContactEmail")}</dt>
                      <dd className="min-w-0 [overflow-wrap:anywhere]">
                        <a href={myLinks.mail} className="inline-flex min-h-11 items-center text-[var(--wh-primary)] underline-offset-2 hover:underline">{myContact.email}</a>
                      </dd>
                    </div>
                  ) : null}
                  {myContact.phone && myLinks.call ? (
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <dt className="text-xs font-medium tracking-wide text-[var(--wh-foreground-subtle)] uppercase">{t("memberInvite.factContactPhone")}</dt>
                      <dd className="min-w-0 [overflow-wrap:anywhere]">
                        <a href={myLinks.call} className="inline-flex min-h-11 items-center text-[var(--wh-primary)] underline-offset-2 hover:underline">{formatPhone(myContact.phone)}</a>
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
            </div>
            {me ? (
              <MemberProfileForm
                householdId={householdId}
                memberId={me.id}
                initial={{
                  displayName: me.displayName,
                  dateOfBirth: me.dateOfBirth,
                  nickname: me.nickname,
                  nicknamePreferred: me.nicknamePreferred ?? false,
                  relationship: me.relationship,
                  occupation: me.occupation,
                  schoolOrWorkLocation: me.schoolOrWorkLocation,
                  specialOccasionLabel: me.specialOccasionLabel,
                  specialOccasionDate: me.specialOccasionDate,
                  gender: me.gender,
                  notes: me.notes,
                  memberType: me.memberType,
                  workArrangement: me.workArrangement ?? null,
                  workHours: me.workHours ?? null,
                }}
                workOptions={me.memberType === "adult" ? WORK_ARRANGEMENTS.map((value) => ({ value, label: t(`setupWizard.work.${value}`) })) : undefined}
                office={me.memberType === "adult" ? officeField(myOffice) : undefined}
                contact={
                  myContact === undefined
                    ? undefined
                    : {
                        email: myContact?.email ?? "",
                        phone: phoneForEditing(myContact),
                        signInEmail: user?.email ?? null,
                        labels: {
                          email: t("memberInvite.contact.email"),
                          phone: t("memberInvite.contact.phone"),
                          hint: t("memberInvite.contact.hint"),
                          useSignIn: t("memberInvite.contact.useSignIn"),
                        },
                      }
                }
              />
            ) : (
              <UserRound aria-hidden className="size-5 shrink-0 text-[var(--wh-foreground-subtle)]" />
            )}
          </div>
          {me ? (
            <MemberAvatarControl
              householdId={householdId}
              memberId={me.id}
              displayName={me.displayName}
              avatarUrl={me.avatarUrl}
              labels={{
                add: t("settingsHome.avatar.add"),
                change: t("settingsHome.avatar.change"),
                uploading: t("settingsHome.avatar.uploading"),
                remove: t("settingsHome.avatar.remove"),
                removing: t("settingsHome.avatar.removing"),
              }}
            />
          ) : (
            <Avatar name={view.displayName} size="xl" imageUrl={(await viewer.avatarUrl) ?? undefined} />
          )}
          <PrivacyNote line={t("privacyNote.line")} more={t("privacyNote.more")} />
        </CollapsibleSection>

        <CollapsibleSection icon={Languages} tone="primary" title={t("profileHome.group.preferences")} intro={personal[0]?.meta}>
          <SettingsRows rows={personal} />
        </CollapsibleSection>

        <CollapsibleSection icon={ShieldCheck} tone="primary" title={t("settingsHome.group.privacy")} intro={t("settingsHome.privacy.meta")}>
          <SettingsRows rows={privacy} />
        </CollapsibleSection>

        <section id="account" className="scroll-mt-20">
          <SectionHeader title={t("settingsHome.group.account")} />
          <Card className="mb-3 p-2">
            <SettingsRows rows={[{ icon: KeyRound, tone: "primary", title: t("changePassword.title"), meta: t("changePassword.meta"), href: "/settings/password" }]} />
          </Card>
          <form action={signOut}>
            <Button type="submit" variant="secondary" className="w-full gap-2">
              <LogOut aria-hidden className="size-4" /> {t("nav.logout")}
            </Button>
          </form>
        </section>

        <QuoteCard>{t("settingsHome.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
