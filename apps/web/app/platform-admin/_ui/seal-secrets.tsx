"use client";

import { useActionState } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";

import { sealSavedSecretsAction, type SealSecretsState } from "../seal-secrets-action";

const IDLE: SealSecretsState = { ok: null, message: null };

/** How many saved website sign-ins are still in the clear, and the one button that encrypts them. */
export function SealSecrets({ keyReady, left }: { keyReady: boolean; left: number | null }) {
  const [state, run, running] = useActionState(sealSavedSecretsAction, IDLE);
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {!keyReady
          ? "The encryption key isn't set in Vercel (CONNECTION_SECRETS_KEY), so new passwords are refused."
          : left === null
            ? "Couldn't check just now. Reload to try again."
            : left === 0
              ? "Everything saved is encrypted."
              : `${left} saved before encryption was added ${left === 1 ? "is" : "are"} not encrypted yet.`}
      </p>
      {keyReady && left ? (
        <form action={run}>
          <Button type="submit" disabled={running}>{running ? "Encrypting…" : "Encrypt them now"}</Button>
        </form>
      ) : null}
      <div aria-live="polite">{state.message ? <Alert tone={state.ok ? "info" : "risk"}>{state.message}</Alert> : null}</div>
    </div>
  );
}
