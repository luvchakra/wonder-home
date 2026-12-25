import { sameSitePath } from "@wonderhome/core/security/same-site-path";

/** Where a new account goes: back to what they came for, else to setting up a household. */
export function afterSignUp(next: unknown): string {
  const safe = sameSitePath(next);
  return safe && safe !== "/" ? safe : "/welcome";
}
