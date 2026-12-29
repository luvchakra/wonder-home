import { CircleAlert, Lightbulb, Megaphone, MessageSquareText, Sparkles } from "lucide-react";
import type { ComponentType } from "react";
import { z } from "zod";

import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { FEEDBACK_STATUSES, feedbackAreaKey, type FeedbackKind, type FeedbackStatus } from "@wonderhome/core/feedback/feedback";
import { FEEDBACK_VIEWS, listFeedbackForStaff, type FeedbackView } from "@wonderhome/core/feedback/repository";
import { en } from "@wonderhome/core/i18n/messages/en";
import { translator } from "@wonderhome/core/i18n/translate";
import { ticketNumbers } from "@wonderhome/core/feedback/tickets";
import { feedbackOpen, feedbackTicketsOn } from "@wonderhome/core/platform/settings";
import { platformCan } from "@wonderhome/core/platform/admin";
import { Card } from "@wonderhome/core/ui/card";
import { IconTile, type IconTone } from "@wonderhome/core/ui/icon-tile";
import { SegmentedControl } from "@wonderhome/core/ui/segmented-control";

import { platformStaff } from "../../_lib/platform-staff";
import { Pager, pageNumber, when } from "../_ui/directory";
import { PageBody, PageTitle, Panel } from "../_ui/page-title";
import { AnswerForm } from "./answer-form";
import { FeedbackSwitch } from "./feedback-switch";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feedback / complaints · Platform admin", robots: { index: false, follow: false } };

const KIND: Record<FeedbackKind, { label: string; icon: ComponentType<{ className?: string }>; tone: IconTone }> = {
  feature: { label: "About a feature", icon: Sparkles, tone: "ai" },
  idea: { label: "An idea", icon: Lightbulb, tone: "home" },
  issue: { label: "A problem", icon: CircleAlert, tone: "attention" },
  complaint: { label: "A complaint", icon: Megaphone, tone: "people" },
  comment: { label: "A comment", icon: MessageSquareText, tone: "primary" },
};
const STATUS: Record<FeedbackStatus, string> = { new: "Not looked at yet", reviewing: "Being looked at", planned: "Planned", done: "Done", declined: "Not planned" };
const EMPTY: Record<FeedbackView, string> = {
  new: "Nothing new to read. What people send from Feedback / complaints arrives here.",
  open: "Nothing is in hand. Mark something as Being looked at or Planned and it moves here.",
  closed: "Nothing is finished yet. Done and Not planned end up here.",
};

/** What people using WonderHome have written to the team, and the team's answer to each (story 16-015). */
export default async function PlatformFeedbackPage({ searchParams }: { searchParams: Promise<{ view?: string; page?: string; message?: string }> }) {
  const staff = await platformStaff("feedback.manage");
  if (!staff) return null; // the layout has already answered 404
  const sp = await searchParams;
  const view: FeedbackView = sp.view && Object.hasOwn(FEEDBACK_VIEWS, sp.view) ? (sp.view as FeedbackView) : "new";
  const page = pageNumber(sp.page);
  const admin = adminClientFor(adminGrant.platformAdmin(staff, "read feedback about WonderHome"));
  // The one message a customer ticket links to.
  const only = z.uuid().safeParse(sp.message).data;
  const [found, open, tickets] = await Promise.all([listFeedbackForStaff(admin, staff, { view, page: only ? 1 : page, only }), feedbackOpen(admin), feedbackTicketsOn(admin)]);
  const numbers = await ticketNumbers(admin, found?.rows.map((item) => item.id) ?? []);
  const canChange = platformCan(staff, "settings.manage");
  const t = translator("en", en);
  const statuses = FEEDBACK_STATUSES.map((value) => ({ value, label: STATUS[value] }));

  return (
    <PageBody>
      <PageTitle title="Feedback / complaints" subtitle="Ideas, problems, complaints and comments people sent about WonderHome. They see where theirs stands and your reply on their own Feedback / complaints page." />
      <Panel
        title="Let people send feedback and complaints"
        description="Off hides Feedback / complaints everywhere in the app and refuses anything new. What has arrived stays here to read and answer."
      >
        <FeedbackSwitch what="open" label="Let people send feedback and complaints" on={open} canChange={canChange} />
      </Panel>
      <Panel
        title="Make a customer ticket of each message"
        description="On sends the words of each new message to the WonderApps portal as a ticket, with no name or home. Keep it off until the privacy page says so."
      >
        <FeedbackSwitch what="tickets" label="Make a customer ticket of each message" on={tickets} canChange={canChange} />
      </Panel>
      <SegmentedControl
        label="Which feedback"
        active={only ? "" : view}
        segments={[
          { key: "new", label: "New", href: "/platform-admin/feedback" },
          { key: "open", label: "In hand", href: "/platform-admin/feedback?view=open" },
          { key: "closed", label: "Closed", href: "/platform-admin/feedback?view=closed" },
        ]}
      />
      {found === null ? (
        <p className="text-sm text-[var(--wh-foreground-muted)]">Feedback is not on this database yet: apply migration 20261223110000_app_feedback.</p>
      ) : found.rows.length === 0 ? (
        <p className="text-sm text-[var(--wh-foreground-muted)]">{only ? "This message is no longer here: it was removed, or its time was up." : EMPTY[view]}</p>
      ) : (
        <>
          <ul className="space-y-3">
            {found.rows.map((item) => {
              const kind = KIND[item.kind];
              return (
                <li key={item.id}>
                  <Card className="space-y-4">
                    <div className="flex items-start gap-3">
                      <IconTile icon={kind.icon} tone={kind.tone} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold break-words">
                          {kind.label} · {t(feedbackAreaKey(item.area))}
                        </p>
                        <p className="text-sm break-words text-[var(--wh-foreground-muted)]">
                          {item.from ?? "Someone"} · {when(item.createdAt)}
                          {item.handledAt ? ` · last answered ${when(item.handledAt)}` : ""}
                          {numbers.has(item.id) ? ` · ticket ${numbers.get(item.id)}` : ""}
                        </p>
                      </div>
                    </div>
                    <p className="text-sm break-words whitespace-pre-wrap">{item.message}</p>
                    <AnswerForm id={item.id} status={item.status} reply={item.reply ?? ""} statuses={statuses} />
                  </Card>
                </li>
              );
            })}
          </ul>
          <Pager base="/platform-admin/feedback" params={{ view: view === "new" ? "" : view }} page={page} total={found.total} />
        </>
      )}
    </PageBody>
  );
}
