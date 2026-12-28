import { Suspense } from "react";
import { may } from "@wonderhome/core/billing/repository";
import { flags } from "@wonderhome/core/config/flags";
import { currentSessionId, listMessages, type ConversationMessage } from "@wonderhome/core/conversation/repository";
import { listHouseholdPlaces } from "@wonderhome/core/homeplaces/repository";
import { englishNoticeKey } from "@wonderhome/core/conversation/reply-language";
import { requestT } from "@wonderhome/core/i18n/request";
import { listMembers, isHouseholdAdmin } from "@wonderhome/core/identity/households";
import { childrenWithClasses, listActivities } from "@wonderhome/core/school/activities";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { loadMemberLiveEngine, loadVoiceSettings, speechKeySource } from "@wonderhome/core/voice/repository";
import { effectiveLiveEngine, gateLiveEngine } from "@wonderhome/core/voice/live-engine";
import { EmptyState } from "@wonderhome/core/ui/states";
import { Sparkles } from "lucide-react";

import { geminiFix, geminiLiveGate } from "../_lib/gemini-live";
import { homesendReviewLabels } from "../_lib/homesend-labels";
import { requireSession } from "../_lib/session";
import { openKeyAlerts } from "@wonderhome/core/ai/key-alert-status";
import { KeyAlertBanner } from "../_components/key-alert-banner";
import { NeedsYou } from "../_components/needs-you";
import { Assistant, type AssistantMessage } from "./assistant";
import type { PlaceMark } from "./place-cards";
import { ConversationSearch } from "./conversation-search";
import { WelcomeVoice } from "./welcome-voice";
import { startWelcome } from "../_lib/hometalk-welcome";
import { offerToFillDetails } from "@wonderhome/core/hometalk/details-offer";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { assistantLabels, conversationSearchLabels } from "./hometalk-labels";

export const metadata = { title: "HomeTalk" };
export const dynamic = "force-dynamic";

/**
 * HomeTalk — talk or text, one conversation engine for both (module 04).
 *
 * The history is read here with the member's own client, so what reaches the
 * browser is what RLS lets this person see. New turns go through the API.
 */
export default async function AiPage({ searchParams }: { searchParams: Promise<{ q?: string; welcome?: string }> }) {
  const [{ q, welcome }, session] = await Promise.all([searchParams, requireSession("/ai")]);
  const { supabase, membership, viewer, secondary, locale } = session;
  const timeStyle = { locale: locale.format.locale, hour12: locale.preferences.timeFormat === "12h" };
  const labels = assistantLabels(locale.t, timeStyle);

  // Everything the screen needs that does not depend on anything else, in one
  // wave: the plan, the voice settings, the family, where speech goes, whether
  // Gemini Live may run, this person's conversation and the place book. Right
  // after setup the welcome is written first, so its conversation is read
  // after it (below), never before.
  const householdId = membership.household.id;
  const welcoming = welcome === "1";
  const entitlementRead = may(supabase, householdId, "conversation.text");
  const membersRead = listMembers(supabase, householdId, membership.household.ownerMemberId).catch(() => []);
  const openSessionRead = welcoming ? Promise.resolve(null) : currentSessionId(supabase, householdId, membership.memberId).catch(() => null);
  // Something in HomeSend is missing a detail HomeTalk can ask: offered once, as a question (14-050).
  // HomeTalk's words are written with the service role; a server without one (E2E) simply makes no offer.
  // It waits for the plan, the family and the open session, and for nothing else below.
  const offerRead = Promise.all([entitlementRead, membersRead, openSessionRead])
    .then(([plan, people, openSessionId]) => {
      const offerAdmin = plan.allowed && !welcoming && membership.memberType === "adult" ? serviceClientOrNull() : null;
      return offerAdmin
        ? offerToFillDetails(supabase, offerAdmin, {
            householdId,
            memberId: membership.memberId,
            people: people.filter((member) => member.status === "active").map((member) => ({ id: member.id, displayName: member.displayName, nickname: member.nickname, memberType: member.memberType })),
            t: locale.t,
            now: new Date(),
            openSessionId,
          })
        : null;
    })
    .catch(() => null);
  // The open session's history is read alongside the offer (audit B6): the
  // offer is said in that same session unless it had to open a new one, and
  // then that one is read after it, as before.
  const openHistory = openSessionRead.then((id) => (id ? listMessages(supabase, householdId, id, 30).catch(() => []) : null));
  const [entitlement, voiceEntitlement, voiceSettings, memberLiveEngine, members, speechKey, gate, openSessionId, knownPlaces, activities, keyAlerts] = await Promise.all([
    entitlementRead,
    may(supabase, householdId, "conversation.voice"),
    loadVoiceSettings(supabase, householdId),
    loadMemberLiveEngine(supabase, householdId, membership.memberId),
    membersRead,
    speechKeySource(householdId).catch(() => "none" as const),
    geminiLiveGate(supabase, householdId),
    openSessionRead,
    listHouseholdPlaces(supabase, householdId).catch(() => []),
    // Each child's own classes, for HomeSend's review: a class is picked, not typed (rule 20).
    listActivities(supabase, householdId).catch(() => []),
    // An AI key a provider stopped taking (2026-10-26): said here, and the live button explains instead of failing.
    openKeyAlerts(supabase, householdId),
  ]);
  const kids = childrenWithClasses(members, activities);
  // A sustained, hands-free exchange is still voice underneath — gated the
  // same way tap-to-speak already is, and by the deployment's own rollout
  // flag (config/flags.ts: "flags gate rollout, never authorization").
  const liveConversationAvailable = flags().voice_conversation && voiceEntitlement.allowed;
  // Whether speech goes through a provider or stays in the browser. Both
  // have to be true: Google chosen with no key anywhere behind it would be
  // a control that does nothing.
  const serverVoice = voiceSettings.provider === "google" && speechKey !== "none";
  // Gemini Live only where the household chose it and the server agrees it
  // may run now — key, consent, plan and flag. Anything else is WonderHome's
  // own live loop, so the control never leads somewhere that cannot answer.
  // A member may switch engines in the composer; the household's setting is
  // where it starts. The token route re-checks all of this per session.
  const geminiAvailability = gate.availability;
  // Where it is off for a reason this person can change, the picker links straight to it and comes back here.
  const fix = geminiFix(geminiAvailability, { canManage: session.view.permissions.includes("household.manage"), returnTo: "/ai", t: locale.t });
  const voiceKeyAlert = keyAlerts.find((alert) => alert.purpose === "gemini_voice" || (alert.purpose === "assistant" && alert.provider === "google"));
  const geminiLive = !geminiAvailability.available
    ? { available: false, reason: geminiAvailability.reason, ...(fix ? { fix } : {}) }
    : voiceKeyAlert
      ? { available: false, reason: locale.t(`reminder.aiKey.body.${voiceKeyAlert.kind}` as "reminder.aiKey.body.out_of_credits", { provider: "Google" }) }
      : { available: true };
  // The one effective engine for this member: their own saved choice, else
  // the household default — the single value the composer and Settings both
  // read (voice/live-engine.ts). Gated so the control never offers Gemini
  // where it may not run; the composer re-gates and the token route rechecks.
  const liveEngine = gateLiveEngine(effectiveLiveEngine(memberLiveEngine, voiceSettings.liveEngine), geminiLive.available);
  const liveEngineExplicit = memberLiveEngine !== null;

  let initialMessages: AssistantMessage[] = [];
  let placeMarks: Record<string, PlaceMark> = {};
  // Straight after setup: the welcome is written into the conversation once,
  // before the history is read, so it is simply the newest messages.
  const welcomeWords = entitlement.allowed && welcoming ? await startWelcome(supabase, membership).catch(() => null) : null;
  const offered = await offerRead;
  if (entitlement.allowed) {
    // The offer names the session it was said in, so the first load shows it without a second lookup (14-050).
    const sessionId = offered ? offered.sessionId : welcoming ? await currentSessionId(supabase, householdId, membership.memberId) : openSessionId;
    if (sessionId) {
      const history = (sessionId === openSessionId ? await openHistory : null) ?? (await listMessages(supabase, householdId, sessionId, 30).catch(() => []));
      initialMessages = history
        .filter((message) => message.role !== "system")
        .map((message) => ({
          id: message.id,
          role: message.role as "member" | "assistant",
          text: shownText(message),
          at: message.createdAt.toISOString(),
          action: message.action ? { id: message.action.id, status: message.action.status, preview: message.action.preview, fingerprint: message.action.fingerprint ?? null, awaitingAdult: message.action.awaitingAdult ?? null } : null,
          places: message.places ?? null,
          amaf: message.amaf ?? null,
          choices: message.choices ?? null,
          questionOnly: message.questionOnly === true,
        }));
      if (offered && !initialMessages.some((message) => message.id === offered.messageId)) {
        initialMessages.push({ id: offered.messageId, role: "assistant", text: offered.text, at: offered.at, action: null, places: null, amaf: null, choices: offered.choices });
      }
      if (initialMessages.some((message) => message.places && message.places.length > 0)) {
        placeMarks = Object.fromEntries(knownPlaces.map((place) => [place.placeId, place.status]));
      }
    }
  }

  return (
    <AppShell
      active="ai"
      viewer={viewer}
      secondary={secondary}
      pathname="/ai"
      title="HomeTalk"
      fill
      headerSearch={entitlement.allowed ? <ConversationSearch
            householdId={membership.household.id}
            timeZone={membership.household.timezone}
            labels={conversationSearchLabels(locale.t, timeStyle)}
          /> : undefined}
    >
      <KeyAlertBanner alerts={keyAlerts} manages={session.view.permissions.includes("household.manage")} t={locale.t} className="mx-4 mt-2 sm:mx-0" />
      {/* The one "Needs you" list at the top of HomeTalk (2026-11-14): HomeSend's questions, proposals and approvals together, three at most. */}
      {entitlement.allowed ? (
        <Suspense fallback={null}>
          <NeedsYou supabase={supabase} householdId={householdId} timeZone={membership.household.timezone} language={locale.preferences.language} t={locale.t} className="mx-4 mt-2 sm:mx-0 lg:max-h-[40dvh] lg:shrink-0 lg:overflow-y-auto" />
        </Suspense>
      ) : null}
      {welcomeWords ? (
        <WelcomeVoice householdId={membership.household.id} texts={welcomeWords} serverVoice={serverVoice} language={voiceSettings.language} label={locale.t("welcome.listen")} />
      ) : null}
      {entitlement.allowed ? (
        <Assistant
          householdId={membership.household.id}
          memberName={viewer.displayName}
          memberAvatarUrl={(await viewer.avatarUrl) ?? null}
          firstName={viewer.displayName.split(" ")[0] ?? viewer.displayName}
          initialMessages={initialMessages}
          initialQuery={typeof q === "string" && q.trim() ? q.trim().slice(0, 500) : undefined}
          liveConversationAvailable={liveConversationAvailable}
          serverVoice={serverVoice}
          voiceLanguage={voiceSettings.language}
          liveEngine={liveEngine}
          liveEngineExplicit={liveEngineExplicit}
          geminiLive={geminiLive}
          kids={kids}
          familyNames={members.map((member) => member.displayName)}
          needsAdult={membership.memberType !== "adult"}
          canAddChild={isHouseholdAdmin(membership)}
          timeZone={membership.household.timezone}
          labels={labels}
          homeSendLabels={homesendReviewLabels(locale.t, locale.preferences.language)}
          placeMarks={placeMarks}
        />
      ) : (
        <EmptyState
          icon={Sparkles}
          tone="ai"
          title={locale.t("hometalk.ui.notInPlan")}
          description={entitlement.reason}
        />
      )}
    </AppShell>
  );
}

/**
 * A reply as it was shown (story 22-005): the checked translation when there
 * was one, otherwise the validated English with the line saying why.
 */
function shownText(message: ConversationMessage): string {
  const shown = message.localized;
  if (!shown) return message.content;
  if (shown.text) return shown.text;
  const t = requestT();
  return `${message.content}\n\n${t(englishNoticeKey(shown.fallback))}`;
}

function serviceClientOrNull() {
  try {
    return createAdminClient();
  } catch {
    return null;
  }
}
