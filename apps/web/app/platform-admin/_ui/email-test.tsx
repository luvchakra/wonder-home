"use client";

import { useActionState } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { Field } from "@wonderhome/core/ui/field";

import { testEmailAction, type EmailTestState } from "../email-test-actions";

const IDLE: EmailTestState = { ok: null, message: null };

/** One address, two tests: what WonderHome sends itself, and what signing in sends. */
export function EmailTest({ signInThroughMailbox }: { signInThroughMailbox: boolean }) {
  const [state, run, running] = useActionState(testEmailAction, IDLE);
  return (
    <div className="space-y-3">
      <p className="text-sm text-[var(--wh-foreground-muted)]">
        {signInThroughMailbox
          ? "Reminders, invitations, sign-up and password-reset emails all go through the mailbox below."
          : "Reminders and invitations go through the mailbox below. Sign-up and password-reset emails don't yet: Supabase sends those with its own mail settings."}
      </p>
      <form action={run} className="space-y-3">
        <Field label="Send a test to" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" name="kind" value="mailbox" variant="secondary" disabled={running}>
            Send test email
          </Button>
          <Button type="submit" name="kind" value="sign-in" variant="secondary" disabled={running}>
            Send password-reset test
          </Button>
        </div>
        <p className="text-sm text-[var(--wh-foreground-muted)]">The password-reset test needs an address that already has a WonderHome account. The password changes only if the link is used.</p>
      </form>
      {running ? <p role="status" className="text-sm">Sending…</p> : state.message ? <Alert tone={state.ok ? "info" : "risk"}>{state.message}</Alert> : null}
    </div>
  );
}
