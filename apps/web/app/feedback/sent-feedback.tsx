"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import type { ChoiceChip } from "@wonderhome/core/ui/choice-chips";

import { removeFeedbackAction } from "./actions";
import { FeedbackForm, type FeedbackFormLabels } from "./feedback-form";

export type SentFeedbackLabels = { edit: string; remove: string; removeAsk: string; removeYes: string; keep: string; failed: string };

const ICON_BUTTON =
  "grid size-11 shrink-0 place-items-center rounded-[var(--wh-radius-sm)] text-[var(--wh-foreground-subtle)] hover:bg-[var(--wh-surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wh-primary)]";

/**
 * One piece of feedback this person sent. The words come ready-rendered from
 * the server (`children`); this adds reword, while the team has not picked it
 * up, and remove, which is asked once more because it cannot be undone.
 */
export function SentFeedback({
  householdId,
  item,
  editable,
  kinds,
  areas,
  formLabels,
  labels,
  heading,
  children,
}: {
  householdId: string;
  item: { id: string; kind: string; area: string; message: string };
  editable: boolean;
  kinds: readonly ChoiceChip[];
  areas: readonly ChoiceChip[];
  formLabels: FeedbackFormLabels;
  labels: SentFeedbackLabels;
  heading: ReactNode;
  children: ReactNode;
}) {
  const [mode, setMode] = useState<"read" | "edit" | "remove">("read");
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  const remove = () =>
    start(async () => {
      const answer = await removeFeedbackAction(item.id).catch(() => ({ ok: false }));
      setFailed(!answer.ok);
    });

  return (
    <li className="space-y-3 py-4 first:pt-1 last:pb-1">
      <div className="flex items-start gap-3">
        {heading}
        {mode === "read" ? (
          <div className="flex shrink-0">
            {editable ? (
              <button type="button" aria-label={labels.edit} onClick={() => setMode("edit")} className={ICON_BUTTON}>
                <Pencil aria-hidden className="size-4" />
              </button>
            ) : null}
            <button type="button" aria-label={labels.remove} onClick={() => setMode("remove")} className={ICON_BUTTON}>
              <Trash2 aria-hidden className="size-4" />
            </button>
          </div>
        ) : null}
      </div>
      {mode === "edit" ? (
        <FeedbackForm householdId={householdId} kinds={kinds} areas={areas} labels={formLabels} editing={item} onDone={() => setMode("read")} />
      ) : (
        children
      )}
      {mode === "remove" ? (
        <div className="space-y-2 rounded-[var(--wh-radius-sm)] bg-[var(--wh-surface-muted)] p-3">
          <p className="text-sm font-medium">{labels.removeAsk}</p>
          {failed ? <Alert>{labels.failed}</Alert> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={remove}>
              {labels.removeYes}
            </Button>
            <Button type="button" variant="secondary" disabled={pending} onClick={() => setMode("read")}>
              {labels.keep}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
