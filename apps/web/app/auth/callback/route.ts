import { NextResponse } from "next/server";

import { createClient } from "@wonderhome/core/db/server";
import { adminClientFor, adminGrant } from "@wonderhome/core/db/admin-context";
import { claimMembers } from "@wonderhome/core/identity/member-phone";
import { applyPlatformAdminsVariable } from "@wonderhome/core/platform/admins-variable";
import { justCreated, recordTermsAcceptance } from "@wonderhome/core/legal/terms";
import { log } from "@wonderhome/core/observability/logger";
import { sameSitePath } from "@wonderhome/core/security/same-site-path";

/**
 * Where Supabase returns a person after it has verified them.
 *
 * Both the password recovery link and the Google redirect land here carrying
 * a one-time code. Exchanging it is what writes the session cookies, so this
 * handler is the only thing standing between a verified identity and a
 * signed-in session — and it runs on the server, where the cookies can be set
 * with the flags the browser will not let script touch.
 *
 * A link in WonderHome's own emails carries `token_hash` instead of a code. A
 * code only works in the browser that asked for it, and on a phone the mail
 * app often opens a different one; the hash works in any.
 *
 * `next` is checked rather than trusted. It arrives in a URL, and a URL is
 * something an attacker can compose and send to somebody: an open redirect
 * here would let a phishing link finish its journey on our domain.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = safeNext(url.searchParams.get("next"));

  const tokenHash = url.searchParams.get("token_hash");
  const type = emailLinkType(url.searchParams.get("type"));

  if (!code && !(tokenHash && type)) {
    const error = url.searchParams.get("error_description") ?? url.searchParams.get("error");
    if (error) log.warn("auth callback returned without a code", { reason: error });
    return NextResponse.redirect(new URL("/sign-in?error=link", url.origin));
  }

  const supabase = await createClient();
  const { data, error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : await supabase.auth.verifyOtp({ token_hash: tokenHash!, type: type! });

  if (error) {
    log.warn("auth callback could not verify the link", { reason: error.code ?? "unknown" });
    // A confirmation link opened twice: the account works, so signing in still reaches the invitation.
    const invitation = next.startsWith("/invite/") ? `&next=${encodeURIComponent(next)}` : "";
    return NextResponse.redirect(new URL(`/sign-in?error=link${invitation}`, url.origin));
  }

  // A first Google sign-in makes the account; an email one was recorded when they signed up.
  if (data.user && justCreated(data.user) && data.user.app_metadata?.provider === "google") {
    await recordTermsAcceptance(adminClientFor(adminGrant.signedRequest("supabase-auth", "record that a new account agreed to the terms")), data.user.id, "google");
  }
  // Google, a confirmed email, any provider: a family member the household
  // recorded with this verified email becomes that member here.
  await claimMembers(supabase);
  // Platform staff listed in WONDERHOME_PLATFORM_ADMINS by a verified email.
  if (data.user) await applyPlatformAdminsVariable(data.user.id, { force: true });
  return NextResponse.redirect(new URL(next, url.origin));
}

/** The kinds of link WonderHome emails (`email/auth-email.ts`). */
const LINK_TYPES = ["email", "recovery", "invite", "email_change"] as const;

function emailLinkType(value: string | null): (typeof LINK_TYPES)[number] | null {
  return LINK_TYPES.find((type) => type === value) ?? null;
}

/** Only a path on this site, never another origin (`sameSitePath`). */
function safeNext(value: string | null): string {
  return sameSitePath(value) ?? "/";
}

export const dynamic = "force-dynamic";
