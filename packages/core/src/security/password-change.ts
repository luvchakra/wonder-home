/**
 * Who may set a new password, and on what proof (HUB-18, HOME-41).
 *
 * Being signed in is not enough: someone holding an unlocked phone is signed
 * in too. The proof is the current password, or a one-time link or code that
 * reached the account's own address in the last half hour (a "Forgot
 * password?" email). Pure; the actions in `apps/web/app/(auth)` ask it.
 */

export const LINK_PROOF_MS = 30 * 60 * 1000;

/**
 * How a session says it began with something sent to the person: `otp` for a
 * link WonderHome emails (and a texted code), the others for links Supabase
 * sends itself.
 */
const SENT_TO_THEM = new Set(["otp", "recovery", "invite", "magiclink"]);

/**
 * Whether this session was opened by such a link just now. `amr` comes from
 * the verified session token, so a browser can't write it, and its time is
 * when the link was used: renewing the session doesn't move it.
 */
export function openedByFreshLink(amr: unknown, now = Date.now()): boolean {
  if (!Array.isArray(amr)) return false;
  return (amr as { method?: unknown; timestamp?: unknown }[]).some(
    (entry) =>
      typeof entry?.method === "string" &&
      SENT_TO_THEM.has(entry.method) &&
      typeof entry.timestamp === "number" &&
      now - entry.timestamp * 1000 < LINK_PROOF_MS,
  );
}

/** An account that only signs in with Google or a phone has no password to change. */
export function signsInWithPassword(providers: unknown): boolean {
  return Array.isArray(providers) && providers.includes("email");
}
