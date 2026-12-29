"use client";

import { useOptimistic, useState, useTransition } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Switch } from "@wonderhome/core/ui/switch";

import { setFeedbackOpenAction, type AnswerState } from "./actions";

/** The one switch for Send feedback (owner, 2026-12-25). Support staff see where it stands; owners and operators change it. */
export function FeedbackSwitch({ open, canChange }: { open: boolean; canChange: boolean }) {
  const [shown, setShown] = useOptimistic(open);
  const [result, setResult] = useState<AnswerState>(null);
  const [saving, start] = useTransition();

  const change = (next: boolean) =>
    start(async () => {
      setShown(next);
      setResult(await setFeedbackOpenAction(next).catch(() => ({ tone: "risk" as const, message: "That couldn't be saved. Try again." })));
    });

  return (
    <div className="space-y-3">
      <div className="flex min-h-11 items-center gap-3">
        <Switch checked={shown} onCheckedChange={change} disabled={!canChange || saving} label="Let people send feedback and complaints" />
        <span className="text-sm font-medium">{shown ? "On" : "Off"}</span>
      </div>
      {canChange ? null : <p className="text-sm text-[var(--wh-foreground-muted)]">An owner or operator can change this.</p>}
      <div aria-live="polite">{result ? <Alert tone={result.tone}>{result.message}</Alert> : null}</div>
    </div>
  );
}
