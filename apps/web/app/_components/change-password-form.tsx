"use client";

import { useActionState } from "react";

import { Alert } from "@wonderhome/core/ui/alert";
import { Button } from "@wonderhome/core/ui/button";
import { PasswordField } from "@wonderhome/core/ui/password-field";

import { changePasswordAction } from "../(auth)/password-actions";
import type { PasswordErrorCode } from "../_lib/password-change-state";

export type ChangePasswordLabels = {
  current: string;
  password: string;
  passwordHint: string;
  confirm: string;
  submit: string;
  saving: string;
  show: string;
  hide: string;
  done: string;
  errors: Record<PasswordErrorCode, string>;
};

/** The current password, then the new one twice. React empties the fields once it is answered. */
export function ChangePasswordForm({ email, labels }: { email: string; labels: ChangePasswordLabels }) {
  const [state, action, pending] = useActionState(changePasswordAction, {});
  const toggle = { showLabel: labels.show, hideLabel: labels.hide };

  return (
    <form action={action} className="space-y-4">
      {state.code ? <Alert>{labels.errors[state.code]}</Alert> : null}
      {state.done ? <Alert tone="info">{labels.done}</Alert> : null}
      {/* Tells a password manager which account's password this is. */}
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <PasswordField label={labels.current} name="current" autoComplete="current-password" required maxLength={200} {...toggle} />
      <PasswordField label={labels.password} name="password" autoComplete="new-password" required minLength={8} maxLength={200} hint={labels.passwordHint} {...toggle} />
      <PasswordField label={labels.confirm} name="confirm" autoComplete="new-password" required minLength={8} maxLength={200} {...toggle} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? labels.saving : labels.submit}
      </Button>
    </form>
  );
}
