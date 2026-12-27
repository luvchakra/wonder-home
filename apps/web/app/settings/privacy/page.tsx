import Link from "@wonderhome/core/ui/quiet-link";
import { Clock, Crown, Download, ShieldCheck, Trash2 } from "lucide-react";

import { loadDataUse } from "@wonderhome/core/ai/privacy-repository";
import { loadBillingTerms } from "@wonderhome/core/billing/account";
import { hasHealthContent } from "@wonderhome/core/household/full-export";
import { ownerCandidates } from "@wonderhome/core/household/ownership";
import { isHouseholdOwner, mayDownloadOwnData } from "@wonderhome/core/household/reset-policy";
import { buildPersonalView } from "@wonderhome/core/identity/views";
import { deletionStanding, listPrivacyRequests } from "@wonderhome/core/privacy/repository";
import { DELETION_GRACE_DAYS } from "@wonderhome/core/privacy/retention";
import { loadRetentionWindow } from "@wonderhome/core/privacy/retention-window-repository";
import { latestVerification } from "@wonderhome/core/security/step-up-repository";
import { checkStepUp } from "@wonderhome/core/security/step-up";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Alert } from "@wonderhome/core/ui/alert";
import { Card } from "@wonderhome/core/ui/card";
import { IconTile } from "@wonderhome/core/ui/icon-tile";
import { Badge } from "@wonderhome/core/ui/pill";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";

import {
  cancelDeletionAction,
  confirmItIsYouAction,
  handOverOwnershipAction,
  requestDeletionAction,
} from "../../(auth)/privacy-actions";
import {
  CancelDeletionForm,
  ConfirmItIsYouForm,
  DeletionForm,
  OwnershipForm,
} from "../../_components/privacy-forms";
import { staffStepUp } from "../../_lib/platform-step-up";
import { downloadLabels, stepUpLabels } from "../reset-home/labels";
import { DownloadFullData, GoogleConfirm } from "../reset-home/reset-forms";
import { RetentionWindowPicker } from "../../_components/retention-window-picker";
import { formatDate, requireSession } from "../../_lib/session";
import { OpenOnHash } from "../../_components/open-on-hash";
import {
  cancelDeletionLabels,
  confirmItIsYouLabels,
  dataUseLines,
  deletionFormLabels,
  ownershipFormLabels,
  retentionRows,
  retentionWindowLabels,
} from "../../_lib/settings-labels";

export const metadata = { title: "Privacy" };
export const dynamic = "force-dynamic";

/**
 * The Privacy Centre (story 15-007).
 *
 * Four questions a household is entitled to a straight answer to: what leaves
 * here, how long you keep it, can I have a copy, and can I make you stop.
 *
 * Everything on this page is the real answer rather than a statement of
 * intent. The retention table is the same module the code reads; the export
 * description is generated from the sections the export actually contains; and
 * the two irreversible actions are gated on a step-up this page checks rather
 * than assumes.
 */
export default async function PrivacyCentrePage({ searchParams }: { searchParams: Promise<{ handedOver?: string }> }) {
  const [session, { handedOver }] = await Promise.all([requireSession("/settings/privacy"), searchParams]);
  const { supabase, membership, viewer, secondary } = session;
  const householdId = membership.household.id;
  const timezone = membership.household.timezone;
  const view = buildPersonalView(membership);
  const now = new Date();

  // "Download my data" (owner, 2026-11-20: everyone downloads): every adult and helper, never a child.
  const downloadDecision = mayDownloadOwnData(membership, "app");
  const isOwner = isHouseholdOwner(membership);
  const [dataUse, requests, deletionProof, retentionWindow, stepUp, healthPresent, candidates, terms] = await Promise.all([
    loadDataUse(supabase, householdId),
    listPrivacyRequests(supabase, householdId).catch(() => []),
    latestVerification(supabase, membership.memberId, "deletion"),
    loadRetentionWindow(supabase, householdId),
    staffStepUp(),
    downloadDecision.ok ? hasHealthContent(supabase, householdId).catch(() => true) : Promise.resolve(false),
    isOwner ? ownerCandidates(supabase, householdId, membership.memberId) : Promise.resolve([]),
    isOwner ? loadBillingTerms(supabase, householdId) : Promise.resolve(null),
  ]);

  const google = stepUp.method === "google";
  const mayDelete = google ? Boolean(stepUp.freshUntil) : checkStepUp(deletionProof, "deletion", now).ok;
  const pendingDeletion = requests.find(
    (request) => request.kind === "deletion" && (request.status === "pending" || request.status === "ready"),
  );
  // An owner nobody can take over from closes the home with their data.
  const standing = deletionStanding({ isOwner, candidates: candidates.length, terms });
  const closesHome = standing === "closes_home" || standing === "paid_plan";
  const manages = view.permissions.includes("household.manage");
  const windowValue = retentionWindow.days === null ? "off" : String(retentionWindow.days);
  const { t, format, preferences } = session.locale;
  const cleanupLabels = retentionWindowLabels(t);
  // The link keeps its own styling wherever the sentence puts it.
  const [changeBefore, changeAfter] = t("settingsPage.privacy.changeIn", { link: "{link}" }).split("{link}");

  return (
    <AppShell
      active="more"
      viewer={viewer}
      secondary={secondary}
      pathname="/settings/privacy"
      back={{ href: "/settings", label: t("settingsPage.backToSettings") }}
      title={t("settingsPage.privacy.title")}
    >
      <div className="space-y-6">
        <OpenOnHash />
        <header className="wh-rise">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("settingsPage.privacy.heading")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.privacy.lede")}</p>
        </header>

        <section>
          <SectionHeader title={t("settingsPage.ai.section.share")} />
          <Card className="space-y-3">
            <div className="flex items-start gap-3">
              <IconTile icon={ShieldCheck} tone="primary" />
              <ul className="min-w-0 flex-1 space-y-1.5">
                {dataUseLines(t, dataUse).map((line) => (
                  <li key={line} className="text-sm text-[var(--wh-foreground-muted)]">{line}</li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-[var(--wh-foreground-subtle)]">
              {changeBefore}
              <Link href="/settings/ai" className="font-medium text-[var(--wh-primary)] underline-offset-2 hover:underline">
                {t("settingsPage.privacy.changeInLink")}
              </Link>
              {changeAfter}
            </p>
          </Card>
        </section>

        <section id="retention" className="scroll-mt-20">
          <SectionHeader title={t("settingsPage.privacy.section.retention")} />
          <Card className="p-2">
            <ul className="divide-y divide-[var(--wh-border)]">
              {retentionRows(t, format).map((row) => (
                <li key={row.key} className="flex items-start gap-3 px-2 py-3">
                  <IconTile icon={Clock} tone="neutral" size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{row.label}</p>
                    <p className="text-xs text-[var(--wh-foreground-muted)]">{row.because}</p>
                  </div>
                  <Badge tone={row.kept ? "handled" : "neutral"}>{row.days}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="mt-3">
            <RetentionWindowPicker
              householdId={householdId}
              value={windowValue}
              options={cleanupLabels.options}
              manages={manages}
              labels={cleanupLabels}
            />
          </Card>
        </section>

        <section id="export" className="scroll-mt-20">
          <SectionHeader title={t("settingsPage.privacy.section.export")} />
          <Card className="space-y-4">
            <div className="flex items-start gap-3">
              <IconTile icon={Download} tone="care" />
              <div className="min-w-0 flex-1 space-y-1.5 text-sm text-[var(--wh-foreground-muted)]">
                <p>{t("resetHome.mine.meta")}</p>
                <p>{t("resetHome.mine.private")}</p>
              </div>
            </div>

            {downloadDecision.ok ? (
              <DownloadFullData
                householdId={householdId}
                stepUp={stepUp}
                next="/settings/privacy#export"
                labels={{ ...downloadLabels(t), button: t("resetHome.mine.button") }}
                language={preferences.language}
                askHealthPassword={healthPresent}
              />
            ) : (
              <p className="rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2 text-sm text-[var(--wh-foreground-muted)]">{t("resetHome.mine.child")}</p>
            )}
          </Card>
        </section>

        {isOwner || handedOver ? (
          <section id="ownership" className="scroll-mt-20">
            <SectionHeader title={t("settingsPage.privacy.ownership.title")} />
            <Card className="space-y-4">
              {isOwner ? (
                <>
                  <div className="flex items-start gap-3">
                    <IconTile icon={Crown} tone="primary" />
                    <p className="min-w-0 flex-1 text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.privacy.ownership.body")}</p>
                  </div>
                  {candidates.length > 0 ? (
                    <>
                      <GoogleConfirm stepUp={stepUp} next="/settings/privacy#ownership" labels={stepUpLabels(t)} language={preferences.language} />
                      <OwnershipForm
                        action={handOverOwnershipAction}
                        householdId={householdId}
                        candidates={candidates}
                        askPassword={!google}
                        blocked={google && !stepUp.freshUntil}
                        labels={ownershipFormLabels(t)}
                      />
                    </>
                  ) : (
                    <div className="space-y-2 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2 text-sm text-[var(--wh-foreground-muted)]">
                      <p>{t("settingsPage.privacy.ownership.none")}</p>
                      <Link href="/family#add" className="inline-block font-medium text-[var(--wh-primary)] underline-offset-2 hover:underline">
                        {t("settingsPage.privacy.ownership.invite")}
                      </Link>
                    </div>
                  )}
                </>
              ) : (
                <Alert tone="info">{t("settingsPage.privacy.ownership.done")}</Alert>
              )}
            </Card>
          </section>
        ) : null}

        <section id="delete" className="scroll-mt-20">
          <SectionHeader title={t("settingsPage.privacy.section.delete")} />
          <Card className="space-y-4">
            <div className="flex items-start gap-3">
              <IconTile icon={Trash2} tone="risk" />
              <div className="min-w-0 flex-1 space-y-1.5 text-sm text-[var(--wh-foreground-muted)]">
                <p>{t("settingsPage.privacy.delete.grace", { count: DELETION_GRACE_DAYS })}</p>
                <p>{t(closesHome ? "settingsPage.privacy.delete.closesGoes" : "settingsPage.privacy.delete.goes")}</p>
                <p>{t(closesHome ? "settingsPage.privacy.delete.closesStays" : "settingsPage.privacy.delete.stays")}</p>
              </div>
            </div>

            {pendingDeletion ? (
              <div className="space-y-3 rounded-[var(--wh-radius-sm)] bg-[var(--wh-attention-soft)]/60 p-4">
                <p className="text-sm font-medium">
                  {pendingDeletion.actsAt
                    ? t("settingsPage.privacy.delete.dueOn", { date: formatDate(timezone, pendingDeletion.actsAt, "long") })
                    : t("settingsPage.privacy.delete.due")}
                </p>
                <p className="text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.privacy.delete.canStop")}</p>
                {isOwner ? <p className="text-sm text-[var(--wh-foreground-muted)]">{t("settingsPage.privacy.delete.closesWaits")}</p> : null}
                <CancelDeletionForm
                  action={cancelDeletionAction}
                  householdId={householdId}
                  requestId={pendingDeletion.id}
                  labels={cancelDeletionLabels(t)}
                />
              </div>
            ) : standing === "hand_over_first" || standing === "paid_plan" ? (
              <div className="space-y-2 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] px-3 py-2 text-sm text-[var(--wh-foreground-muted)]">
                <p>{t(standing === "paid_plan" ? "settingsPage.privacy.delete.paidPlan" : "settingsPage.privacy.delete.owner")}</p>
                {standing === "paid_plan" ? (
                  <Link href="/settings/plan" className="inline-block font-medium text-[var(--wh-primary)] underline-offset-2 hover:underline">
                    {t("settingsPage.privacy.delete.paidPlanLink")}
                  </Link>
                ) : null}
              </div>
            ) : (
              <>
                {google ? (
                  <GoogleConfirm stepUp={stepUp} next="/settings/privacy#delete" labels={stepUpLabels(t)} language={preferences.language} />
                ) : mayDelete ? null : (
                  <ConfirmItIsYouForm
                    action={confirmItIsYouAction}
                    householdId={householdId}
                    purpose="deletion"
                    labels={confirmItIsYouLabels(t, "deletion")}
                  />
                )}
                <DeletionForm
                  action={requestDeletionAction}
                  householdId={householdId}
                  confirmed={mayDelete}
                  labels={deletionFormLabels(t, closesHome)}
                />
              </>
            )}
          </Card>
        </section>

        {requests.length > 0 ? (
          <section>
            <SectionHeader title={t("settingsPage.privacy.section.requests")} />
            <Card className="p-2">
              <ul className="divide-y divide-[var(--wh-border)]">
                {requests.map((request) => (
                  <li key={request.id} className="flex items-center gap-3 px-2 py-3">
                    <IconTile
                      icon={request.kind === "export" ? Download : Trash2}
                      tone={request.kind === "export" ? "care" : "risk"}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">
                        {request.kind === "export" ? t("settingsPage.privacy.request.export") : t("settingsPage.privacy.request.deletion")}
                      </p>
                      <p className="text-xs text-[var(--wh-foreground-muted)]">
                        {formatDate(timezone, request.createdAt, "long")}
                        {request.refusalReason ? ` · ${request.refusalReason}` : ""}
                      </p>
                    </div>
                    <Badge tone={request.status === "cancelled" ? "neutral" : "handled"}>{t(`settingsPage.privacy.request.status.${request.status}`)}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ) : null}

        <QuoteCard>{t("settingsPage.privacy.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
