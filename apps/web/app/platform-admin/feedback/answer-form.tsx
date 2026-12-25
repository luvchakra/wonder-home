"use client";

import { startTransition, useActionState, useState } from "react";

import { FEEDBACK_MAX, type FeedbackStatus } from "@wonderhome/core/feedback/feedback";
import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { Select } from "@wonderhome/core/ui/select";
import { TextareaField } from "@wonderhome/core/ui/textarea-field";

import { answerFeedbackAction } from "./actions";

/** Where it stands, and a reply. Both are kept in state, so a refused save loses nothing typed. */
export function AnswerForm({ id, status, reply, statuses }: { id: string; status: FeedbackStatus; reply: string; statuses: readonly { value: FeedbackStatus; label: string }[] }) {
  const [state, action, pending] = useActionState(answerFeedbackAction, null);
  const [chosen, setChosen] = useState<string>(status);
  const [words, setWords] = useState(reply);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        // Not `action={…}`: React resets a form after its action, and the select would jump back.
        event.preventDefault();
        const data = new FormData();
        data.set("id", id);
        data.set("status", chosen);
        data.set("reply", words);
        startTransition(() => action(data));
      }}
    >
      <Select label="Where it stands" name={`status-${id}`} value={chosen} onChange={(event) => setChosen(event.target.value)}>
        {statuses.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <TextareaField label="Reply (optional)" name={`reply-${id}`} hint="The person who sent this sees it, and nobody else in their household." maxLength={FEEDBACK_MAX} value={words} onChange={(event) => setWords(event.target.value)} />
      {state ? <Alert tone={state.tone}>{state.message}</Alert> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
