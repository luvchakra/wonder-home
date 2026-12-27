import { Send } from "lucide-react";
import Link from "@wonderhome/core/ui/quiet-link";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HouseholdMembership } from "@wonderhome/core/identity/schemas";

import { consumableNames, purchaseLabels } from "@wonderhome/core/commerce/repository";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { getHomeSendAddress, platformHomeSendEmailDomain } from "@wonderhome/core/homesend/addresses";
import { listHomeSendChanges } from "@wonderhome/core/homesend/changes";
import { listSetAsideLastDay, todayCounts } from "@wonderhome/core/homesend/daily-summary";
import { ingestFile, ingestText } from "@wonderhome/core/homesend/ingest";
import { countArchivedHomeSendItems, listArchiveReasons, listArchivedHomeSendItems, listHomeSendItems } from "@wonderhome/core/homesend/repository";
import { loadNeedsYou } from "@wonderhome/core/hometalk/needs-you-repository";
import { recoverWhen } from "@wonderhome/core/homebrain/intake/when";
import { consumeShareHandoff } from "@wonderhome/core/homesend/share-handoff";
import { isHouseholdAdmin, listMembers } from "@wonderhome/core/identity/households";
import { childrenWithClasses, listActivities } from "@wonderhome/core/school/activities";
import { whatsappConfigFromEnv } from "@wonderhome/core/notifications/whatsapp";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Alert } from "@wonderhome/core/ui/alert";
import { Card } from "@wonderhome/core/ui/card";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { EmptyState } from "@wonderhome/core/ui/states";
import { formatWhatsAppNumber, whatsappBusinessNumber } from "@wonderhome/core/whatsapp/linking";
import { listWhatsAppLinks } from "@wonderhome/core/whatsapp/repository";

import { HomeSendChannels, HomeSendWhatsAppButton } from "../_components/home-send-channels";
import { HomeSendInbox } from "../_components/home-send-inbox";
import { HomeSendArchived, SetAsideFold } from "../_components/home-send-archived";
import { homesendPageLabels } from "../_lib/homesend-labels";
import { requireSession } from "../_lib/session";
import { addIfAllowed } from "../(auth)/home-send-auto";

export const metadata = { title: "HomeSend" };

/** "Added recently" looks back this many days (the owner, 2026-11-03). */
const RECENT_DAYS = 7;
/** Changes are read further back than the list, so an item changed this week still shows what it did before. */
const CHANGES_DAYS = 60;
/** Set-aside items shown on the page; the rest are behind "See everything set aside". */
const SET_ASIDE_SHOWN = 10;
/** Items kept unread because AI sharing is off, shown at once; the rest appear as these are filled in. */
const UNREAD_SHOWN = 30;
/** How long a link to an unread item's file works: long enough to fill the form in. */
const FILE_LINK_SECONDS = 3600;

export const dynamic = "force-dynamic";

/** Why a share from the phone's share sheet did not arrive, by the `?shareError=` the share route sets. */
const SHARE_ERROR_KEYS = {
  size: "homesend.shareError.size",
  upload: "homesend.shareError.upload",
  rate_limited: "homesend.shareError.rateLimited",
} as const;

const isShareError = (value: string | undefined): value is keyof typeof SHARE_ERROR_KEYS => value !== undefined && Object.hasOwn(SHARE_ERROR_KEYS, value);

/**
 * Resumes a share staged before sign-in (Phase 4's Web Share Target
 * handoff) — the same classify-then-save step a signed-in upload/paste
 * already runs, just reached from `/sign-in?next=/home-send?handoff=...`
 * instead of the confirm form's own submit. A missing or expired token is
 * silently nothing to resume, same as `consumeShareHandoff` treats both.
 */
async function resumeShareHandoff(
  supabase: SupabaseClient,
  membership: HouseholdMembership,
  token: string,
): Promise<string | null> {
  const content = await consumeShareHandoff(createAdminClient(), token);
  if (!content) return null;

  const actor = { householdId: membership.household.id, memberId: membership.memberId };
  try {
    const outcome =
      content.kind === "file"
        ? await ingestFile(supabase, actor, { bytes: new Uint8Array(content.fileBytes), claimedType: content.fileContentType })
        : await ingestText(supabase, actor, { text: content.rawText });
    // Put in place on arrival, as a signed-in share is (14-066).
    if (!outcome.duplicate) await addIfAllowed(supabase, membership, outcome.itemId, { createdByMemberId: membership.memberId }).catch(() => null);
    return outcome.itemId;
  } catch {
    // A share that cannot be taken in now is not worth failing the page
    // over; the inbox simply does not show it.
    return null;
  }
}

/**
 * HomeSend's own screen: the "Inputs" end of the pipeline architecture/
 * README describes, on its own page rather than only the composer's
 * paperclip. Drag a photo or file on, paste a forwarded message, and
 * HomeBrain reads it — the review step is the same confirm-before-routing
 * form the paperclip already uses (`HomeSendConfirmStep`), never a second
 * write path. Adding this screen is a deliberate exception to "one door,
 * not two" (CLAUDE.md rule 13): HomeSend is one pipeline, and this is a
 * second *surface* for the same one door, not a competing "Ask AI" shortcut
 * bolted onto an unrelated screen — the paperclip in HomeTalk stays exactly
 * as it was.
 */
export default async function HomeSendPage({
  searchParams,
}: {
  searchParams: Promise<{ handoff?: string; shareError?: string; view?: string; shared?: string }>;
}) {
  const [{ handoff, shareError, view: viewParam, shared: sharedParam }, session] = await Promise.all([searchParams, requireSession("/home-send")]);
  const { supabase, membership, view, viewer, secondary, locale } = session;
  const { t } = locale;
  const householdId = membership.household.id;

  // A shared photo/text staged before sign-in — resume it once, then land
  // on the clean URL so a reload never tries to consume the same (already
  // deleted) token twice.
  if (handoff) {
    const resumed = await resumeShareHandoff(supabase, membership, handoff);
    redirect(resumed ? `/home-send?shared=${encodeURIComponent(resumed)}` : "/home-send");
  }

  const shell = {
    active: "more" as const,
    viewer,
    secondary,
    pathname: "/home-send",
    back: { href: "/more", label: t("common.back") },
    title: t("nav.item.homesend"),
  };

  if (view.tone === "child") {
    return (
      <AppShell {...shell}>
        <EmptyState icon={Send} tone="ai" title={t("homesend.childView.title")} description={t("homesend.childView.description")} />
      </AppShell>
    );
  }

  // Archived (the 30-day archive): kept, restorable, nothing added.
  if (viewParam === "archived") {
    const archived = await listArchivedHomeSendItems(supabase, householdId, 100);
    const reasons = await listArchiveReasons(supabase, householdId, archived.map((item) => item.id));
    const labels = homesendPageLabels(t, locale.preferences.language);
    return (
      <AppShell {...shell} back={{ href: "/home-send", label: labels.inbox.archived.back }} title={labels.inbox.archived.title}>
        <HomeSendArchived householdId={householdId} isAdmin={isHouseholdAdmin(membership)} viewerMemberId={membership.memberId} viewerType={membership.memberType} items={archived} reasons={Object.fromEntries(reasons)} labels={labels} />
      </AppShell>
    );
  }

  // WhatsApp is a channel only once the deployment has a business number
  // to show; before that no card, tab or link offers it (story 14-016).
  const whatsappNumber = whatsappConfigFromEnv() ? whatsappBusinessNumber() : null;
  const emailConfigured = platformHomeSendEmailDomain() !== null;
  const isAdmin = isHouseholdAdmin(membership);
  const now = new Date();
  // Only what this screen can show: the items touched in the week it covers, and their recent changes.
  const recently = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  const [touched, members, changes, address, whatsappLinks, activities, archivedCount, setAside, needsYou, setAsideToday, unread] = await Promise.all([
    listHomeSendItems(supabase, householdId, { touchedSince: recently }).catch(() => []),
    listMembers(supabase, householdId, membership.household.ownerMemberId).catch(() => []),
    listHomeSendChanges(supabase, householdId, { since: new Date(now.getTime() - CHANGES_DAYS * 86_400_000) }).catch(() => []),
    getHomeSendAddress(supabase, householdId).catch(() => null),
    whatsappNumber ? listWhatsAppLinks(supabase, householdId).catch(() => []) : Promise.resolve([]),
    // Each child's own classes, so a class outside school is picked, not typed (rule 20).
    listActivities(supabase, householdId).catch(() => []),
    countArchivedHomeSendItems(supabase, householdId),
    // "Set aside": the most recent few, each with its reason and Restore; the rest one tap away.
    listArchivedHomeSendItems(supabase, householdId, SET_ASIDE_SHOWN).catch(() => []),
    // How many things need a word from this person, for the opening sentence.
    loadNeedsYou(supabase, householdId).catch(() => ({ shown: [], total: 0 })),
    // What HomeSend set aside on its own in the last day, for today's report (2026-11-20).
    listSetAsideLastDay(supabase, householdId).catch(() => []),
    // Kept unread because the household doesn't share it with an AI provider: a person fills these in (HOME-26).
    listHomeSendItems(supabase, householdId, { notShared: true, limit: UNREAD_SHOWN }).catch(() => []),
  ]);
  // An older item that something was added from this week, though the item itself was not touched: read only when there is one.
  const loaded = new Set(touched.map((item) => item.id));
  const older = [...new Set(changes.filter((change) => Date.parse(change.createdAt) >= recently.getTime() && !loaded.has(change.intakeId)).map((change) => change.intakeId))];
  const allItems = older.length > 0 ? [...touched, ...(await listHomeSendItems(supabase, householdId, { ids: older.slice(0, 100) }).catch(() => []))].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : touched;
  const unreadPaths = unread.flatMap((item) => (item.filePath ? [item.filePath] : []));
  const [setAsideReasons, unreadFiles] = await Promise.all([
    listArchiveReasons(supabase, householdId, setAside.map((item) => item.id)).catch(() => new Map()),
    // Signed as this person, so the file rules decide who gets a link.
    unreadPaths.length > 0 ? supabase.storage.from("home-send").createSignedUrls(unreadPaths, FILE_LINK_SECONDS).then(({ data }) => data ?? [], () => []) : Promise.resolve([]),
  ]);
  const fileUrls = new Map(unreadFiles.map((file) => [file.path, file.signedUrl]));

  // One list, no channel tabs (the owner, 2026-11-03): where something came from is in its detail.
  // A waiting item's day and time, from its own words, whatever kind it was
  // read as: items read before dates were kept for every kind open with them too.
  const timezone = membership.household.timezone;
  const items = allItems.map((item) =>
    item.extracted && (item.status === "received" || item.status === "classified") ? { ...item, extracted: recoverWhen(item.extracted, { timezone, now: new Date(item.createdAt) }) } : item,
  );
  const myWhatsApp = whatsappLinks.find((link) => link.memberId === membership.memberId) ?? null;

  const kids = childrenWithClasses(members, activities);
  // "Nothing waits" (2026-11-14): nothing is reviewed here any more, except what the household's own
  // AI-sharing choice left unread, which only a person can fill in. What needs a person is one
  // question in the "Needs you" list at the top of HomeTalk, with a default after 24 hours; this
  // page is the send box, what was added recently (with Undo) and what was set aside (with Restore).
  // "Added recently": what was added (and anything undone) in the last week, by its newest change.
  const since = recently.getTime();
  const lastChange = new Map<string, number>();
  for (const change of changes) lastChange.set(change.intakeId, Math.max(lastChange.get(change.intakeId) ?? 0, Date.parse(change.createdAt) || 0));
  const history = items
    .filter((item) => (item.status === "routed" || item.status === "undone") && (lastChange.get(item.id) ?? Date.parse(item.createdAt)) >= since)
    .slice(0, 30);
  // "Got it" after a share from the phone (14-066): read from the item itself, never from the URL's say-so.
  const sharedItem = sharedParam ? items.find((item) => item.id === sharedParam) : undefined;
  const sharedTitle = sharedItem?.extracted?.title?.trim() || t("homesend.shared.something");
  const sharedChange = sharedItem?.status === "routed" ? changes.find((change) => change.intakeId === sharedItem.id && !change.undoneAt) : undefined;
  const shared = sharedChange
    ? { notice: t(sharedChange.changeType === "updated" ? "homesend.shared.moved" : "homesend.shared.added", { title: sharedTitle }), changeId: sharedChange.id, title: sharedTitle, itemId: sharedChange.intakeId, whole: sharedChange.domain === "purchase" }
    : null;
  const sharedNote = sharedItem && !shared
    ? sharedItem.status === "failed"
      ? t("homesend.shared.failed")
      : sharedItem.status === "classified"
        ? t("homesend.shared.waiting", { title: sharedTitle })
        : sharedItem.status === "received"
          ? t("homesend.shared.reading")
          : null
    : null;
  // The opening sentence (rule 7): how many things need a word, and where they are.
  const lead = needsYou.total > 0 ? t("homesend.lead.needsYou", { count: needsYou.total }) : unread.length > 0 ? t("homesend.lead.notShared", { count: unread.length }) : t("homesend.lead.allClear");
  // "Also added to Groceries: White T-shirt" — each need by name, so two of
  // them from one notice can be told apart (and undone) separately.
  // Only what the shown items did goes to the browser, and only those names are looked up.
  const shownIds = new Set([...history.map((item) => item.id), ...(sharedItem ? [sharedItem.id] : [])]);
  const shownChanges = changes.filter((change) => shownIds.has(change.intakeId));
  const groceryIds = shownChanges.filter((change) => change.domain === "grocery_item").map((change) => change.entityId);
  // A receipt's lines, each by what was bought (09-009).
  const purchaseIds = shownChanges.filter((change) => change.domain === "purchase").map((change) => change.entityId);
  const [groceryNames, purchaseNames] = await Promise.all([
    consumableNames(supabase, householdId, groceryIds).catch(() => ({})),
    purchaseLabels(supabase, householdId, purchaseIds).catch(() => ({})),
  ]);

  const labels = homesendPageLabels(t, locale.preferences.language);
  // Today's report (2026-11-20: the daily summary replaces "Looks right?"): what was added, how many are
  // still Checking, what was set aside. The lines, each with Undo or Restore, are the lists below.
  const today = todayCounts({ changes, setAside: setAsideToday, timeZone: timezone, now });
  const todayParts = [
    ...(today.checking > 0 ? [t("homesend.today.checking", { count: today.checking })] : []),
    ...(today.setAside > 0 ? [t("homesend.today.setAside", { count: today.setAside })] : []),
  ];

  return (
    <AppShell {...shell}>
      <div className="space-y-5">
        <header className="wh-rise hidden lg:block">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("nav.item.homesend")}</h1>
        </header>

        {isShareError(shareError) ? <Alert>{t(SHARE_ERROR_KEYS[shareError])}</Alert> : null}
        {sharedNote ? <Alert tone="info">{sharedNote}</Alert> : null}

        <HomeSendInbox
          householdId={householdId}
          kids={kids}
          canAddChild={isAdmin}
          lead={lead}
          leadAction={
            whatsappNumber && membership.memberType === "adult" ? (
              <HomeSendWhatsAppButton number={formatWhatsAppNumber(whatsappNumber)} connected={myWhatsApp !== null} labels={labels.channels} />
            ) : null
          }
          isAdmin={isAdmin}
          viewerMemberId={membership.memberId}
          viewerType={membership.memberType}
          clearCounts={null}
          pending={unread}
          pendingTotal={unread.length}
          moreHref={null}
          failed={[]}
          failedInfo={{}}
          archived={null}
          history={history}
          changes={shownChanges}
          reviews={Object.fromEntries(unread.map((item) => [item.id, { subject: null, reconciliation: null, reason: t("homesend.why.notShared"), fileUrl: (item.filePath && fileUrls.get(item.filePath)) || null }]))}
          groceryNames={groceryNames}
          purchaseNames={purchaseNames}
          labels={labels}
          shared={shared}
          summary={
            // Today's report, right under the opening sentence (rules 7, 17): what WonderHome did with what was sent.
            today.added + today.setAside > 0 ? (
              <Card id="today" className="scroll-mt-20 p-4">
                <p className="text-sm font-semibold">{today.added > 0 ? t("homesend.today.added", { count: today.added }) : t("homesend.today.nothingAdded")}</p>
                <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{[...todayParts, t("homesend.today.undo")].join(" ")}</p>
              </Card>
            ) : null
          }
        />

        {/* Set aside, folded away (owner, 2026-11-20: "clutter free"): one quiet row with its count; Restore,
            Delete and "Delete all set aside" are one tap inside, and the whole list a link beyond. */}
        <SetAsideFold title={t("homesend.setAside.title")} count={archivedCount}>
            <div className="space-y-2">
              <HomeSendArchived householdId={householdId} isAdmin={isAdmin} viewerMemberId={membership.memberId} viewerType={membership.memberType} items={setAside} reasons={Object.fromEntries(setAsideReasons)} labels={labels} compact total={archivedCount} />
              {archivedCount > setAside.length ? (
                <Link href="/home-send?view=archived" className="block text-center text-sm text-[var(--wh-primary)]">
                  {t("homesend.setAside.all", { count: archivedCount })}
                </Link>
              ) : null}
            </div>
        </SetAsideFold>

        <HomeSendChannels
          householdId={householdId}
          isAdmin={isAdmin}
          emailConfigured={emailConfigured}
          address={address}
          labels={labels.channels}
        />

        <QuoteCard>{t("homesend.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
