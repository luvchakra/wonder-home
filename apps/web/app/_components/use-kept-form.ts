import { startTransition, type FormEvent } from "react";

/**
 * Sends a form without React's own `action`, which clears every box when it
 * answers: a dish stopped for an allergy must be planned on the day and slot
 * the person picked, not on the defaults.
 */
export function useKeptForm(send: (form: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => send(form));
  };
}
