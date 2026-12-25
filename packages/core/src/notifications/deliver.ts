import type { SupabaseClient } from "@supabase/supabase-js";

import { firstName } from "../email/layout";
import { formatterFor } from "../i18n/format";
import { parseHouseholdSettings, parseMemberChoices, resolvePreferences } from "../i18n/preferences";
import { translatorFor } from "../i18n/translate";
import { log } from "../observability/logger";
import { isTestEnvironment, outboundAllowed } from "../platform/environment";
import { renderCopy, type NotificationCopy } from "./message";
import { channelAdaptersFromEnv, dispatchToChannels, type ChannelAdapter, type ChannelAttempt, type ChannelNotification, type ChannelPreference, type DeliveryChannel } from "./channels";
import { parsePushTarget } from "./web-push";
import { emailWorthSending, pushWorthSending, type PushReason } from "./push-gate";
import { singleRecipient } from "../email/mailer";
import { channelAllowed, muteKey, mutesFrom } from "./routing";
import { siteOrigin } from "./email";
import { pauseEmailIfRejected } from "./email-health";
import { unsubscribeUrl } from "./unsubscribe";
import { enqueueNotificationRetry } from "./retry";
import { childQuietHours, quietColumns } from "./child-quiet";
import { householdAllowsChannel, loadHouseholdNotificationSettings, loadHouseholdQuietHours } from "./household-settings";
import { endOfQuiet, quietHoursFrom, type QuietHours } from "./timing";

/**
 * Sending a notification beyond the app (stories 06-008, 17-006).
 *
 * The notification row is the in-app delivery, so this only tries the
 * member's other channels — the ones they switched on, with an address, and
 * not in their quiet hours (`selectChannels`). Each attempt leaves one
 * `notification_events` row in closed words: `sent` with the provider's
 * message id (so its later delivery report can find it), or
 * `delivery_failed` with the error code. A fixture channel that refuses
 * because it is not configured leaves nothing — it never tried.
 *
 * Never throws: a channel failing must not fail the notification, which is
 * already in the household's inbox.
 */
export async function deliverNotification(
  admin: SupabaseClient,
  input: {
    householdId: string;
    notificationId: string;
    recipientMemberId: string;
    notification: ChannelNotification;
    /** The reminder as a message, when it has one: sent in the recipient's own language (story 22-006). */
    copy?: NotificationCopy | null;
    /** A reminder timed for this person, or an alert about something that happened (decides whether it may buzz). */
    reason?: PushReason;
    /** What it is about, so the channels this person keeps that kind off are skipped (story 27-002). */
    category?: string | null;
    /** Try only this channel: a retry of the one that failed (story 27-010). */
    only?: DeliveryChannel;
    /** This is a retry, and says so on the event it leaves. */
    retry?: boolean;
    /** This is the morning digest itself, which the digest's own suppression never holds back (story 27-008). */
    digest?: boolean;
    /**
     * A notice about something that just happened, which nobody timed: in the
     * person's quiet hours it stays in the app and goes out when they end. A
     * planned reminder was already placed around them, so it does not ask.
     */
    holdForQuiet?: boolean;
    now?: Date;
  },
  adapters: Record<DeliveryChannel, ChannelAdapter> = channelAdaptersFromEnv(),
): Promise<{ sent: DeliveryChannel[]; failed: DeliveryChannel[] }> {
  const now = input.now ?? new Date();
  try {
    const [{ data }, { data: household }, { data: member }, { data: devices }, { data: muteRows }, householdChoices] = await Promise.all([
      admin
        .from("notification_preferences")
        .select("channel, enabled, quiet_from, quiet_until, quiet_from_minute, quiet_until_minute, target, digest")
        .eq("member_id", input.recipientMemberId),
      admin.from("households").select("timezone, region, currency, measurement_system, default_language").eq("id", input.householdId).maybeSingle(),
      admin.from("household_members").select("display_name, language, date_format, time_format, measurement_system, member_type, date_of_birth").eq("id", input.recipientMemberId).maybeSingle(),
      adapters.push?.live
        ? admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("member_id", input.recipientMemberId)
        : Promise.resolve({ data: [] }),
      input.category ? admin.from("notification_channel_mutes").select("category, channel").eq("member_id", input.recipientMemberId) : Promise.resolve({ data: [] }),
      // The channels the household's Admins turned off for everyone.
      loadHouseholdNotificationSettings(admin, input.householdId),
    ]);
    // The channels this person keeps this kind of reminder off. A critical alert ignores them.
    const kept = new Set(input.notification.priority === "critical" ? [] : mutesFrom(muteRows as { category: unknown; channel: unknown }[] | null).map((mute) => muteKey(mute.category, mute.channel)));
    const channelOn = (channel: DeliveryChannel) =>
      channelAllowed(kept, input.category, channel) && householdAllowsChannel(householdChoices, channel, input.notification.priority);
    // Quiet hours are the household's own clock, never the server's.
    const timeZone = ((household as { timezone?: string } | null)?.timezone ?? "Asia/Kolkata") as string;
    // A child's channels hold their age's quiet hours until a guardian sets their own (story 27-015).
    const childQuiet = childQuietHours({ memberType: String((member as { member_type?: unknown } | null)?.member_type ?? ""), dateOfBirth: (member as { date_of_birth?: string | null } | null)?.date_of_birth ?? null }, now);
    const channelRows = ((data ?? []) as Record<string, unknown>[]).filter((row) => row.channel !== "in_app");
    const preferences: ChannelPreference[] = (channelRows as Record<string, unknown>[]).map((row) => ({
      channel: row.channel as DeliveryChannel,
      enabled: row.enabled === true,
      quietFrom: (row.quiet_from as number | null) ?? null,
      quietUntil: (row.quiet_until as number | null) ?? null,
      quietFromMinute: (row.quiet_from_minute as number | null) ?? 0,
      quietUntilMinute: (row.quiet_until_minute as number | null) ?? 0,
      target: (row.target as string | null) ?? null,
      digest: row.digest === true,
    })).map((preference) => (childQuiet && preference.quietFrom === null && preference.quietUntil === null ? { ...preference, ...quietColumns(childQuiet) } : preference));
    // A channel that carries a morning digest does not also buzz for each ordinary reminder in it (story 27-008):
    // those stay in the app. Anything urgent, and the digest itself, still goes.
    const allowed = (channel: DeliveryChannel) => {
      const digestHolds = !input.digest && input.reason === "reminder" && (input.notification.priority === "normal" || input.notification.priority === "low") && preferences.find((preference) => preference.channel === channel)?.digest === true;
      return channelOn(channel) && !digestHolds;
    };
    // Push reaches each device the person turned it on for (story 23-015),
    // with their push preference's quiet hours, and only when it is worth
    // the interruption (`pushWorthSending`).
    const subscriptions = ((devices ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[]);
    const pushPreference = preferences.find((preference) => preference.channel === "push");
    let pushTargets: ChannelPreference[] = [];
    // A test server buzzes only devices of people on its allow-list, by their account email (docs/test-environment.md).
    const pushHeldOnTest = subscriptions.length > 0 && isTestEnvironment() && !outboundAllowed(await emailAddressFor(admin, input.recipientMemberId));
    if (subscriptions.length > 0 && !pushHeldOnTest && pushPreference?.enabled !== false && allowed("push")) {
      const sentToday = await sentInLastDay(admin, input.recipientMemberId, "push", now);
      if (pushWorthSending({ priority: input.notification.priority, reason: input.reason ?? "alert", sentToday })) {
        pushTargets = subscriptions.map((device) => ({
          ...(pushPreference ?? { channel: "push" as const, enabled: true, quietFrom: null, quietUntil: null }),
          channel: "push" as const,
          enabled: true,
          target: JSON.stringify({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }),
        }));
      }
    }
    // Email goes to the address of the person's own account, and only when it
    // earns an inbox (story 27-001): the same gate shape as push, a higher ceiling.
    const emailPreference = preferences.find((preference) => preference.channel === "email");
    let emailTargets: ChannelPreference[] = [];
    if (emailPreference?.enabled && adapters.email?.live && allowed("email")) {
      const sentToday = await sentInLastDay(admin, input.recipientMemberId, "email", now);
      if (emailWorthSending({ priority: input.notification.priority, reason: input.reason ?? "alert", sentToday })) {
        emailTargets = [{ ...emailPreference, target: await emailAddressFor(admin, input.recipientMemberId) }];
      }
    }
    // Only channels that can actually reach someone; a fixture's "not
    // configured" is not an attempt.
    const live = [...preferences.filter((preference) => preference.channel !== "push" && preference.channel !== "email" && allowed(preference.channel) && adapters[preference.channel]?.live), ...emailTargets, ...pushTargets].filter(
      (preference) => !input.only || preference.channel === input.only,
    );
    if (live.length === 0) return { sent: [], failed: [] };

    const translated = input.copy ? await inRecipientLanguage(input.notification, input.copy, household, member) : input.notification;
    const emailWords = emailTargets.length > 0 ? await emailWordsFor(household, member) : undefined;
    const emailOff = emailTargets.length > 0 ? unsubscribeUrl(siteOrigin(), input.recipientMemberId) : null;
    const notification: ChannelNotification = { url: "/notifications", tag: input.notificationId, ...translated, ...(emailWords ? { emailWords } : {}), ...(emailOff ? { emailOff } : {}) };
    const held = new Set<DeliveryChannel>();
    if (input.holdForQuiet && input.notification.priority !== "critical") {
      // The person's Quiet hours are kept on their in-app row; without any, a child's age, then the household's.
      const ownRow = ((data ?? []) as Record<string, unknown>[]).find((row) => row.channel === "in_app");
      const own = ownRow
        ? quietHoursFrom({
            quietFrom: (ownRow.quiet_from as number | null) ?? null,
            quietUntil: (ownRow.quiet_until as number | null) ?? null,
            quietFromMinute: (ownRow.quiet_from_minute as number | null) ?? 0,
            quietUntilMinute: (ownRow.quiet_until_minute as number | null) ?? 0,
          })
        : null;
      const personal = own ?? childQuiet ?? (ownRow ? null : await loadHouseholdQuietHours(admin, input.householdId));
      for (const preference of live) {
        if (held.has(preference.channel)) continue;
        const until = heldUntil(now, [personal, quietHoursFrom(preference)], timeZone);
        if (until <= now) continue;
        held.add(preference.channel);
        await enqueueNotificationRetry(admin, { householdId: input.householdId, notificationId: input.notificationId, channel: preference.channel, reason: input.reason ?? "alert", at: until });
      }
    }
    const attempts = await dispatchToChannels(live.filter((preference) => !held.has(preference.channel)), notification, now, timeZone, adapters);
    await recordPushOutcomes(admin, attempts, subscriptions, now);
    const rows = attempts.map((attempt) => ({
      household_id: input.householdId,
      notification_id: input.notificationId,
      channel: attempt.channel,
      event_type: attempt.result.ok ? "sent" : "delivery_failed",
      metadata: attempt.result.ok
        ? { ...(attempt.result.providerMessageId ? { providerMessageId: attempt.result.providerMessageId } : {}), ...(input.retry ? { retry: true } : {}) }
        : { code: attempt.result.error.code, retryable: attempt.result.error.retryable, ...(attempt.result.error.providerCode ? { providerCode: attempt.result.error.providerCode } : {}), ...(input.retry ? { retry: true } : {}) },
    }));
    if (rows.length > 0) await admin.from("notification_events").insert(rows);
    // A failure worth another try is queued once per channel; a retry that fails is the queue's to back off (story 27-010).
    if (!input.retry) {
      for (const channel of new Set(attempts.filter((attempt) => !attempt.result.ok && attempt.result.error.retryable).map((attempt) => attempt.channel))) {
        await enqueueNotificationRetry(admin, { householdId: input.householdId, notificationId: input.notificationId, channel, reason: input.reason ?? "alert", now });
      }
    }
    // An address the mail server keeps refusing is paused, not retried forever (story 27-009).
    if (attempts.some((attempt) => attempt.channel === "email" && !attempt.result.ok && attempt.result.error.code === "rejected")) {
      await pauseEmailIfRejected(admin, input.recipientMemberId, now);
    }
    return {
      sent: attempts.filter((attempt) => attempt.result.ok).map((attempt) => attempt.channel),
      failed: attempts.filter((attempt) => !attempt.result.ok).map((attempt) => attempt.channel),
    };
  } catch (thrown) {
    log.warn("notification delivery failed", { reason: thrown instanceof Error ? thrown.name : "unknown" });
    return { sent: [], failed: [] };
  }
}

/** The first moment none of these quiet windows covers; `now` itself when none does. */
export function heldUntil(now: Date, windows: readonly (QuietHours | null)[], timeZone: string): Date {
  let at = now;
  // One window can end inside another: twice over the list settles any two that overlap.
  for (let pass = 0; pass < 2; pass += 1) for (const quiet of windows) if (quiet) at = endOfQuiet(at, quiet, timeZone);
  return at;
}

/** The words in the recipient's language and formats; the stored English whenever that cannot be done. */
async function inRecipientLanguage(
  notification: ChannelNotification,
  copy: NotificationCopy,
  household: Record<string, unknown> | null,
  member: Record<string, unknown> | null,
): Promise<ChannelNotification> {
  if (!household) return notification;
  try {
    const preferences = resolvePreferences(
      member ? parseMemberChoices(member) : parseMemberChoices({}),
      parseHouseholdSettings({ ...household, language: household.default_language }),
    );
    const words = renderCopy(copy, await translatorFor(preferences.language), formatterFor(preferences));
    return { ...notification, title: words.title || notification.title, body: words.body || notification.body };
  } catch {
    return notification;
  }
}

/** How many notifications this person already had on a channel in the last day (the gates' ceilings count these). */
export async function sentInLastDay(admin: SupabaseClient, memberId: string, channel: DeliveryChannel, now: Date): Promise<number> {
  const { count } = await admin
    .from("notification_events")
    .select("id, notifications!inner(recipient_member_id)", { count: "exact", head: true })
    .eq("channel", channel)
    .eq("event_type", "sent")
    .eq("notifications.recipient_member_id", memberId)
    .gte("created_at", new Date(now.getTime() - 86_400_000).toISOString());
  return count ?? 0;
}

/**
 * The address of the member's own account, when it is confirmed. Never an
 * address someone else typed for them: a person's email is theirs to switch
 * on, and a member without an account has nothing to switch on.
 */
export async function emailAddressFor(admin: SupabaseClient, memberId: string): Promise<string | null> {
  const { data: member } = await admin.from("household_members").select("profile_id").eq("id", memberId).maybeSingle();
  const profileId = (member as { profile_id: string | null } | null)?.profile_id;
  if (!profileId) return null;
  const { data } = await admin.auth.admin.getUserById(profileId);
  const user = data?.user;
  return user?.email && user.email_confirmed_at ? singleRecipient(user.email) : null;
}

/** The translator for a recipient: their own language and formats, the household's behind them. Null when it cannot be built. */
export async function translatorForRecipient(household: Record<string, unknown> | null, member: Record<string, unknown> | null) {
  if (!household) return null;
  try {
    const preferences = resolvePreferences(member ? parseMemberChoices(member) : parseMemberChoices({}), parseHouseholdSettings({ ...household, language: household.default_language }));
    return { t: await translatorFor(preferences.language), preferences };
  } catch {
    return null;
  }
}

/** The email's few words in the recipient's language; English whenever that cannot be done. */
export async function emailWordsFor(
  household: Record<string, unknown> | null,
  member: Record<string, unknown> | null,
): Promise<{ open: string; why: string; off: string; hello?: string; settings: string; privacy: string; lang: string } | undefined> {
  const found = await translatorForRecipient(household, member);
  if (!found) return undefined;
  const { t, preferences } = found;
  const name = firstName(member?.display_name);
  return {
    open: t("notificationEmail.open"),
    why: t("notificationEmail.why"),
    off: t("notificationEmail.off"),
    ...(name ? { hello: t("notificationEmail.hello", { name }) } : {}),
    settings: t("notificationEmail.settings"),
    privacy: t("notificationEmail.privacy"),
    lang: preferences.language,
  };
}

/** A device that took the push is marked; one its push service says is gone is forgotten. */
export async function recordPushOutcomes(
  admin: SupabaseClient,
  attempts: readonly ChannelAttempt[],
  subscriptions: readonly { id: string; endpoint: string }[],
  now: Date,
): Promise<void> {
  const sentIds: string[] = [];
  const goneIds: string[] = [];
  for (const attempt of attempts) {
    if (attempt.channel !== "push") continue;
    const endpoint = parsePushTarget(attempt.target ?? null)?.endpoint;
    const device = subscriptions.find((subscription) => subscription.endpoint === endpoint);
    if (!device) continue;
    if (attempt.result.ok) sentIds.push(device.id);
    else if (attempt.result.error.code === "gone") goneIds.push(device.id);
  }
  if (sentIds.length > 0) await admin.from("push_subscriptions").update({ last_sent_at: now.toISOString(), failure_count: 0 }).in("id", sentIds);
  if (goneIds.length > 0) await admin.from("push_subscriptions").delete().in("id", goneIds);
}
