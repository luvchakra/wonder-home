import { ChevronDown, ListChecks } from "lucide-react";
import Link from "@wonderhome/core/ui/quiet-link";

import type { TranslationKey } from "@wonderhome/core/i18n/translate";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Card } from "@wonderhome/core/ui/card";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { channelAdaptersFromEnv } from "@wonderhome/core/notifications/channels";
import { webPushPublicKey } from "@wonderhome/core/notifications/web-push";
import { loadChannelPreferences, loadSmartReminderChoices } from "@wonderhome/core/notifications/preferences";
import { loadMutes, muteKey, ROUTABLE_CHANNELS, type RoutableChannel } from "@wonderhome/core/notifications/routing";
import { loadChannelChecks } from "@wonderhome/core/notifications/channel-check";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { emailAddressFor } from "@wonderhome/core/notifications/deliver";
import { NOTIFICATION_CATEGORIES, REMINDER_POLICIES, TUNABLE_CATEGORIES } from "@wonderhome/core/notifications/policies";
import { loadHouseholdNotificationSettings } from "@wonderhome/core/notifications/household-settings";
import { loadReminderPreferences } from "@wonderhome/core/notifications/reminder-preferences";
import { atLocal, localMoment } from "@wonderhome/core/notifications/timing";

import { saveChannelPreferenceAction, saveQuietHoursAction, saveSmartRemindersAction } from "../../(auth)/notification-preferences-actions";
import { ChannelPreferenceCard } from "../../_components/notification-preferences-form";
import { NotificationCenterCard } from "../../_components/notification-center-card";
import { PushDeviceCard } from "../../_components/push-device-card";
import { QuietHoursCard, SmartRemindersCard } from "../../_components/reminder-settings-form";
import { STARTER_OUTCOMES } from "../../_lib/starter-outcomes";
import { requireSession } from "../../_lib/session";
import { reasonWords } from "../../_lib/channel-check-words";
import { channelPreferenceLabels, reminderPresetLabel, reminderSettingsLabels } from "../../_lib/settings-labels";
import { DeliverySection } from "./delivery-section";
import { HouseholdNotificationsSection } from "./household-section";
import { OpenOnHash } from "../../_components/open-on-hash";

export const metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

/**
 * How WonderHome reaches this person (story 06-008).
 *
 * Every channel `notification_preferences` already stores — in-app, push,
 * email, WhatsApp — gets its own card, each independently on/off with its
 * own quiet hours, because someone can want push silenced overnight while
 * still wanting email waiting for them in the morning. In-app is the one
 * channel actually live today; the rest are honest about not being
 * connected yet rather than pretending a toggle already does something.
 *
 * Admins also find the household's choices and the delivery report here,
 * below their own (design/UI-SIMPLIFICATION-v1.md M1): one page for how
 * WonderHome notifies anyone, instead of three.
 */
export default async function NotificationSettingsPage() {
  const session = await requireSession("/settings/notifications");
  const { supabase, membership, viewer, secondary, view } = session;
  const isAdmin = view.permissions.includes("household.manage");

  // What the household's Admins decided for everyone comes first: it bounds everything below.
  const householdRead = loadHouseholdNotificationSettings(supabase, membership.household.id);
  // Which channels actually reach someone on this deployment (story 17-006):
  // WhatsApp once its Cloud API is configured, in-app always.
  const adapters = channelAdaptersFromEnv();
  // The admin client is made inside the guarded call: a deployment without the service key still shows the page.
  const admin = () => createAdminClient();
  const [household, preferences, mutes, reminderPreferences, smart, { data: responsibilityData }, { data: deviceRows }, checks, accountEmail] = await Promise.all([
    householdRead,
    loadChannelPreferences(supabase, membership.memberId),
    loadMutes(supabase, membership.memberId).catch(() => []),
    householdRead.then((settings) => loadReminderPreferences(supabase, membership.memberId, settings)),
    loadSmartReminderChoices(supabase, membership.memberId),
    supabase
      .from("responsibilities")
      .select("outcome_key, primary_member_id, backup_member_id, playbook_items(name)")
      .eq("household_id", membership.household.id),
    supabase.from("push_subscriptions").select("endpoint").eq("member_id", membership.memberId),
    // Will each channel reach this person, and if not, why (story 27-003).
    Promise.resolve().then(() => loadChannelChecks(admin(), { memberId: membership.memberId, timeZone: membership.household.timezone }, adapters)).catch(() => []),
    Promise.resolve().then(() => emailAddressFor(admin(), membership.memberId)).catch(() => null),
  ]);
  const myEndpoints = ((deviceRows ?? []) as { endpoint: string }[]).map((row) => row.endpoint);
  // What routes reminders to this person (story 23-009): the responsibilities
  // they hold, first or as backup — the same ones the engine reads.
  const routing = ((responsibilityData ?? []) as { outcome_key: string; primary_member_id: string | null; backup_member_id: string | null; playbook_items: { name: string } | { name: string }[] | null }[])
    .filter((row) => row.primary_member_id === membership.memberId || row.backup_member_id === membership.memberId)
    .map((row) => {
      const item = Array.isArray(row.playbook_items) ? row.playbook_items[0] : row.playbook_items;
      const name = item?.name ?? STARTER_OUTCOMES.find((starter) => starter.key === row.outcome_key)?.label ?? row.outcome_key.replace(/[._]/g, " ");
      return { key: row.outcome_key, name, primary: row.primary_member_id === membership.memberId };
    })
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
  const timeZone = membership.household.timezone;
  const { t, format } = session.locale;
  const reminderLabels = reminderSettingsLabels(t);

  // Quiet hours are the in-app channel's own window, to the minute.
  const inApp = preferences.find((preference) => preference.channel === "in_app");
  const clock = (hour: number, minute: number) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const quiet =
    inApp && inApp.quietFrom !== null && inApp.quietUntil !== null
      ? { from: clock(inApp.quietFrom, inApp.quietFromMinute ?? 0), until: clock(inApp.quietUntil, inApp.quietUntilMinute ?? 0) }
      : null;
  const today = localMoment(new Date(), timeZone).dateKey;
  const times = Array.from({ length: 96 }, (_, index) => ({
    value: clock(Math.floor(index / 4), (index % 4) * 15),
    label: format.time(atLocal(today, index * 15, timeZone)),
  }));
  // Email goes only to the confirmed address of the person's own account (story 27-001). Someone
  // with none, a helper who signs in by phone, is not offered it: WhatsApp and push are theirs (27-015).
  const emailOffered = accountEmail !== null;
  // A channel the household turned off for everyone is not offered (a person narrows the household's choices, never widens them).
  const householdAllows = (channel: string) => !(household.channelsOff as readonly string[]).includes(channel);
  const routableChannels = ROUTABLE_CHANNELS.filter(
    (channel) => (channel !== "email" || emailOffered) && adapters[channel].live && householdAllows(channel) && preferences.find((preference) => preference.channel === channel)?.enabled,
  );
  const checkFor = (channel: RoutableChannel) => {
    const check = checks.find((row) => row.channel === channel);
    if (!check || !adapters[channel].live) return undefined;
    const reasons = check.blocks.map((block) => reasonWords(t, block, channel));
    if (check.lastFailure) reasons.push(check.lastFailure === "rejected" ? t("channelCheck.lastFailure.rejected") : t("channelCheck.lastFailure"));
    const paused = preferences.find((preference) => preference.channel === channel)?.pausedReason;
    return {
      ...(paused ? { notice: t("channelCheck.paused") } : {}),
      ready: t("channelCheck.ready"),
      problems: t("channelCheck.problems"),
      reasons: [...new Set(reasons)],
      testable: channel !== "push",
      sendTest: t("channelCheck.sendTest"),
      sending: t("channelCheck.sending"),
      testSent: t("channelCheck.testSent"),
    };
  };

  return (
    <AppShell
      active="more"
      viewer={viewer}
      secondary={secondary}
      pathname="/settings/notifications"
      back={{ href: "/settings", label: t("settingsPage.backToSettings") }}
      title={t("settingsPage.notifications.title")}
    >
      <div className="space-y-6">
        <OpenOnHash />
        <header className="wh-rise">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("settingsPage.notifications.heading")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.notifications.lede")}</p>
        </header>

        {/* The notification center (the owner, 2026-10-22): each kind's on/off, timing and channels in one place. */}
<div id="notification-center" className="scroll-mt-20">
        <NotificationCenterCard
          householdId={membership.household.id}
          kinds={NOTIFICATION_CATEGORIES.map((category) => {
            const tunable = reminderPreferences.find((preference) => preference.category === category);
            return {
              category,
              name: t(`notifications.category.${category}` as TranslationKey),
              ...((TUNABLE_CATEGORIES as readonly string[]).includes(category) && household.kindsOff.includes(category as (typeof TUNABLE_CATEGORIES)[number]) ? { householdOff: true } : {}),
              ...(tunable
                ? {
                    tunable: {
                      preset: tunable.preset,
                      enabled: tunable.enabled,
                      options: REMINDER_POLICIES[tunable.category].presets.map((preset) => ({ value: preset.key, label: reminderPresetLabel(t, preset.key, preset.label) })),
                    },
                  }
                : {}),
            };
          })}
          channels={routableChannels.map((channel) => ({ channel, name: t(`settingsPage.notifications.channel.${channel}` as TranslationKey) }))}
          keptOff={mutes.map((mute) => muteKey(mute.category, mute.channel))}
          householdChannelsOff={household.channelsOff.length > 0}
          labels={{
            title: t("notificationCenter.title"),
            lede: t("notificationCenter.lede"),
            on: t("notificationCenter.on"),
            timing: t("settingsPage.notifications.prefs.timing", { category: "{category}" }),
            when: t("notificationCenter.when"),
            where: t("notificationCenter.where"),
            inApp: t("settingsPage.notifications.channel.in_app"),
            channelFor: t("channelRouting.channelFor", { kind: "{kind}", channel: "{channel}" }),
            off: t("notificationCenter.off"),
            householdOff: t("notificationCenter.householdOff"),
            householdChannelsOff: t("notificationCenter.householdChannelsOff"),
            failed: t("channelRouting.failed"),
          }}
        />
</div>

        {/* Keyed on what is saved, so a saved change redraws the form with it. */}
<div id="quiet-hours" className="scroll-mt-20">
        <QuietHoursCard
          key={quiet ? `${quiet.from}-${quiet.until}` : "off"}
          householdId={membership.household.id} quiet={quiet} times={times} timeZone={timeZone} save={saveQuietHoursAction} labels={reminderLabels} />
</div>

<div id="smart-reminders" className="scroll-mt-20">
        <SmartRemindersCard
          key={`${smart.dailyDigest}-${smart.learnTiming}`}
          householdId={membership.household.id}
          dailyDigest={smart.dailyDigest}
          learnTiming={smart.learnTiming}
          save={saveSmartRemindersAction}
          labels={reminderLabels}
        />
</div>

        <Card id="routing" className="scroll-mt-20 space-y-3">
          {routing.length > 0 ? (
            // Folded like the playbook cards (the owner, 2026-10-29): the owned-outcomes
            // list was a wall that pushed the channels below off-screen. Native
            // <details>/<summary> is the same fold the playbook uses (manage-section.tsx) —
            // collapsed by default, keyboard-operable, chevron rotates on open — so it needs
            // no client component here and no new aria wording. The header and the "change"
            // link stay visible; only the list folds.
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer list-none items-start gap-3 [&::-webkit-details-marker]:hidden">
                <IconTile icon={ListChecks} tone="primary" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold">{t("settingsPage.notifications.routing.title")}</h2>
                  <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.notifications.routing.some")}</p>
                </div>
                <ChevronDown aria-hidden className="mt-1 size-4 shrink-0 text-[var(--wh-foreground-subtle)] transition-transform group-open:rotate-180" />
              </summary>
              <ul className="mt-3 divide-y divide-[var(--wh-border)] border-t border-[var(--wh-border)]">
                {routing.map((row) => (
                  <li key={row.key} className="py-2.5 text-sm">
                    <span className="font-medium">{row.name}</span>
                    <span className="block text-[var(--wh-foreground-muted)]">
                      {row.primary ? t("settingsPage.notifications.routing.primary") : t("settingsPage.notifications.routing.backup")}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <div className="flex items-start gap-3">
              <IconTile icon={ListChecks} tone="primary" />
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">{t("settingsPage.notifications.routing.title")}</h2>
                <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.notifications.routing.none")}</p>
              </div>
            </div>
          )}
          <Link href="/household/responsibilities?tab=mine" className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--wh-primary)] underline-offset-4 hover:underline">
            {t("settingsPage.notifications.routing.change")}
          </Link>
        </Card>

        {/* Push on this phone first: it is what reaches someone in time (story 23-015). */}
<div id="push" className="scroll-mt-20">
        <PushDeviceCard
          householdId={membership.household.id}
          publicKey={webPushPublicKey()}
          myEndpoints={myEndpoints}
          labels={{
            title: t("push.device.title"),
            lede: t("push.device.lede"),
            on: t("push.device.on"),
            off: t("push.device.off"),
            turnOn: t("push.device.turnOn"),
            turnOff: t("push.device.turnOff"),
            test: t("push.device.test"),
            testTitle: t("push.device.testTitle"),
            testBody: t("push.device.testBody"),
            testSent: t("push.device.testSent"),
            working: t("push.device.working"),
            notConfigured: t("push.device.notConfigured"),
            unsupported: t("push.device.unsupported"),
            blocked: t("push.device.blocked"),
            otherDevices: t("push.device.otherDevices", { count: "{count}" }),
          }}
        />
</div>

        <h2 id="channels" className="scroll-mt-20 pt-2 text-base font-semibold">{t("settingsPage.notifications.channels")}</h2>
        {emailOffered ? null : <p className="text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.notifications.noEmail")}</p>}
        <div className="space-y-4">
          {preferences.filter((preference) => (preference.channel !== "email" || emailOffered) && householdAllows(preference.channel)).map((preference) => (
            <ChannelPreferenceCard
              key={preference.channel}
              householdId={membership.household.id}
              tone="attention"
              preference={preference}
              live={adapters[preference.channel].live}
              check={preference.channel === "in_app" ? undefined : checkFor(preference.channel)}
              digestTimes={preference.channel === "in_app" ? undefined : times}
              labels={channelPreferenceLabels(t, preference.channel)}
              save={saveChannelPreferenceAction}
            />
          ))}
        </div>

        {isAdmin ? (
          <>
            <HouseholdNotificationsSection session={session} settings={household} />
            <DeliverySection session={session} />
          </>
        ) : null}

        <QuoteCard>{t("settingsPage.notifications.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
