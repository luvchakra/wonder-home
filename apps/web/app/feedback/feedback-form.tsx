"use client";

import { useId, useState, useTransition } from "react";

import { FEEDBACK_MAX } from "@wonderhome/core/feedback/feedback";
import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { ChoiceChips, type ChoiceChip } from "@wonderhome/core/ui/choice-chips";
import { Select } from "@wonderhome/core/ui/select";
import { TextareaField } from "@wonderhome/core/ui/textarea-field";

import { editFeedbackAction, sendFeedbackAction, type FeedbackResult } from "./actions";

export type FeedbackFormLabels = {
  kindLegend: string;
  areaLabel: string;
  messageLabel: string;
  messageHint: string;
  submit: string;
  submitting: string;
  cancel: string;
  sent: string;
  errors: Record<Extract<FeedbackResult, { ok: false }>["reason"], string>;
};

/**
 * What kind, which part of the app, and the words themselves: both choices are
 * picked, only the feedback is typed (rule 20). The same form sends a new one
 * and rewords one the team has not picked up yet. What was typed stays put
 * until it has really gone.
 */
export function FeedbackForm({
  householdId,
  kinds,
  areas,
  labels,
  editing,
  onDone,
}: {
  householdId: string;
  kinds: readonly ChoiceChip[];
  areas: readonly ChoiceChip[];
  labels: FeedbackFormLabels;
  editing?: { id: string; kind: string; area: string; message: string };
  onDone?: () => void;
}) {
  const [kind, setKind] = useState<string | null>(editing?.kind ?? null);
  const [area, setArea] = useState(editing?.area ?? "app");
  const [message, setMessage] = useState(editing?.message ?? "");
  const [result, setResult] = useState<FeedbackResult | null>(null);
  const [pending, start] = useTransition();
  // Two of these can be on the page at once, so each names its own fields.
  const id = useId();

  const submit = () =>
    start(async () => {
      const input = { kind, area, message };
      const answer = await (editing ? editFeedbackAction(editing.id, input) : sendFeedbackAction(householdId, input)).catch(
        (): FeedbackResult => ({ ok: false, reason: "failed" }),
      );
      setResult(answer);
      if (!answer.ok) return;
      if (editing) return onDone?.();
      setKind(null);
      setArea("app");
      setMessage("");
    });

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) submit();
      }}
    >
      <ChoiceChips legend={labels.kindLegend} name={`kind-${id}`} options={kinds} value={kind} onValueChange={(value) => setKind(value)} disabled={pending} />
      <Select label={labels.areaLabel} name={`area-${id}`} value={area} onChange={(event) => setArea(event.target.value)} disabled={pending}>
        {areas.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <TextareaField
        label={labels.messageLabel}
        name={`message-${id}`}
        hint={labels.messageHint}
        minRows={4}
        className="min-h-28"
        maxLength={FEEDBACK_MAX}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        readOnly={pending}
      />
      {result ? <Alert tone={result.ok ? "info" : "risk"}>{result.ok ? labels.sent : labels.errors[result.reason]}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} className="max-sm:flex-1">
          {pending ? labels.submitting : labels.submit}
        </Button>
        {editing ? (
          <Button type="button" variant="secondary" disabled={pending} onClick={onDone}>
            {labels.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
