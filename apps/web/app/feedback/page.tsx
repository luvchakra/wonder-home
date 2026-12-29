import { CircleAlert, Lightbulb, Megaphone, MessageSquareHeart, MessageSquareText, Sparkles } from "lucide-react";
import type { ComponentType } from "react";

import { getVerifiedUser } from "@wonderhome/core/db/server";
import { FEEDBACK_KINDS, feedbackAreaKey, feedbackAreasFor, type FeedbackKind, type FeedbackStatus } from "@wonderhome/core/feedback/feedback";
import { listOwnFeedback } from "@wonderhome/core/feedback/repository";
import { AppShell } from "@wonderhome/core/shell/app-shell";
import { Card } from "@wonderhome/core/ui/card";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { Badge, type BadgeTone } from "@wonderhome/core/ui/pill";
import { QuoteCard } from "@wonderhome/core/ui/quote-card";
import { SectionHeader } from "@wonderhome/core/ui/section-header";
import { EmptyState } from "@wonderhome/core/ui/states";

import { requireSession } from "../_lib/session";
import { FeedbackForm, type FeedbackFormLabels } from "./feedback-form";
import { SentFeedback } from "./sent-feedback";

export const metadata = { title: "Feedback / complaints", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const KIND_ICON: Record<FeedbackKind, { icon: ComponentType<{ className?: string }>; tone: IconTone }> = {
  feature: { icon: Sparkles, tone: "ai" },
  idea: { icon: Lightbulb, tone: "home" },
  issue: { icon: CircleAlert, tone: "attention" },
  complaint: { icon: Megaphone, tone: "people" },
  comment: { icon: MessageSquareText, tone: "primary" },
};
const STATUS_TONE: Record<FeedbackStatus, BadgeTone> = { new: "neutral", reviewing: "attention", planned: "attention", done: "handled", declined: "neutral" };

/**
 * Send feedback (story 16-015, the owner 2026-12-23): every member, a child or
 * a helper included, can tell the WonderHome team about a feature, an idea, a
 * problem or anything else, and see below where it stands and what was
 * answered. Theirs alone: nobody else in the household sees it.
 */
export default async function FeedbackPage() {
  const session = await requireSession("/feedback");
  const { supabase, membership, viewer, secondary, locale } = session;
  const { t, format } = locale;
  const user = await getVerifiedUser();
  const sent = user ? await listOwnFeedback(supabase, user.id) : null;

  const kinds = FEEDBACK_KINDS.map((kind) => ({ value: kind, label: t(`feedback.kind.${kind}`) }));
  const areas = feedbackAreasFor(secondary.map((item) => item.key)).map((area) => ({ value: area, label: t(feedbackAreaKey(area)) }));
  const labels: FeedbackFormLabels = {
    kindLegend: t("feedback.kind.legend"),
    areaLabel: t("feedback.area.label"),
    messageLabel: t("feedback.message.label"),
    messageHint: t("feedback.message.hint"),
    submit: t("feedback.submit"),
    submitting: t("feedback.sending"),
    cancel: t("feedback.cancel"),
    sent: t("feedback.sent"),
    errors: {
      kind: t("feedback.error.kind"),
      message: t("feedback.error.message"),
      limit: t("feedback.error.limit"),
      failed: t("feedback.error.failed"),
      unavailable: t("feedback.error.unavailable"),
      locked: t("feedback.error.locked"),
      closed: t("feedback.error.closed"),
    },
  };
  const householdId = membership.household.id;

  return (
    <AppShell active="more" viewer={viewer} secondary={secondary} pathname="/feedback" back={{ href: "/more", label: t("common.back") }} title={t("feedback.title")}>
      <div className="space-y-6">
        <header className="wh-rise">
          <h1 className="text-[1.625rem] font-bold tracking-tight sm:text-3xl">{t("feedback.title")}</h1>
          <p className="mt-0.5 text-sm text-[var(--wh-foreground-muted)]">{t("feedback.lede")}</p>
        </header>

        <Card>
          {session.feedbackOn ? (
            <FeedbackForm householdId={householdId} kinds={kinds} areas={areas} labels={labels} />
          ) : (
            <p className="text-sm">{t("feedback.error.closed")}</p>
          )}
        </Card>

        {session.feedbackOn || sent === null || sent.length > 0 ? <section>
          <SectionHeader title={t("feedback.yours.title")} />
          <p className="mb-2 text-sm text-[var(--wh-foreground-muted)]">{t("feedback.yours.private")}</p>
          {sent === null ? (
            <Card>
              <p className="text-sm text-[var(--wh-foreground-muted)]">{t("feedback.yours.loadError")}</p>
            </Card>
          ) : sent.length === 0 ? (
            <EmptyState icon={MessageSquareHeart} title={t("feedback.yours.empty.title")} description={t("feedback.yours.empty.body")} />
          ) : (
            <Card>
              <ul className="divide-y divide-[var(--wh-border)]">
                {sent.map((item) => {
                  const area = { value: item.area, label: t(feedbackAreaKey(item.area)) };
                  return (
                    <SentFeedback
                      key={item.id}
                      householdId={householdId}
                      item={{ id: item.id, kind: item.kind, area: item.area, message: item.message }}
                      editable={session.feedbackOn && item.status === "new"}
                      kinds={kinds}
                      // A part they are no longer offered stays in the list, so rewording never moves it.
                      areas={areas.some((option) => option.value === area.value) ? areas : [...areas, area]}
                      formLabels={{ ...labels, submit: t("common.save"), submitting: t("common.saving") }}
                      labels={{
                        edit: t("feedback.edit"),
                        remove: t("feedback.remove"),
                        removeAsk: t("feedback.removeAsk"),
                        removeYes: t("feedback.removeYes"),
                        keep: t("feedback.keep"),
                        failed: t("common.saveFailed"),
                      }}
                      heading={
                        <>
                          <IconTile icon={KIND_ICON[item.kind].icon} tone={KIND_ICON[item.kind].tone} />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-sm font-medium break-words">
                              {t(`feedback.kind.${item.kind}`)} · {area.label}
                            </p>
                            <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--wh-foreground-subtle)]">
                              {format.date(item.createdAt, "long")}
                              <Badge tone={STATUS_TONE[item.status]}>{t(`feedback.status.${item.status}`)}</Badge>
                            </p>
                          </div>
                        </>
                      }
                    >
                      <p className="text-sm break-words whitespace-pre-wrap">{item.message}</p>
                      {item.reply ? (
                        <div className="rounded-[var(--wh-radius-sm)] bg-[var(--wh-primary-soft)] p-3">
                          <p className="text-xs font-semibold">{t("feedback.reply.title")}</p>
                          <p className="mt-1 text-sm break-words whitespace-pre-wrap">{item.reply}</p>
                        </div>
                      ) : null}
                    </SentFeedback>
                  );
                })}
              </ul>
            </Card>
          )}
        </section> : null}

        <QuoteCard>{t("feedback.quote")}</QuoteCard>
      </div>
    </AppShell>
  );
}
