import { z } from "zod";

import { requireUser } from "@wonderhome/core/api/auth";
import { parseQuery } from "@wonderhome/core/api/query";
import { defineRoute } from "@wonderhome/core/api/route";
import { may } from "@wonderhome/core/billing/repository";
import { createClient } from "@wonderhome/core/db/server";
import { preferencesOf } from "@wonderhome/core/i18n/preferences";
import { translatorFor } from "@wonderhome/core/i18n/translate";
import { requireMembership } from "@wonderhome/core/identity/households";
import { appPath } from "@wonderhome/core/navigation/app-path";

import { homeTalkStarters } from "@/app/_lib/hometalk-starters";

/**
 * What HomeTalk offers to be asked, for this person and the screen they came
 * from (`?from=/bills/…`). Read-only, through the member's own session.
 */
type Params = { params: Promise<{ householdId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { householdId } = await params;

  return defineRoute({ authenticate: requireUser }, async () => {
    const { from } = parseQuery(request, z.object({ from: z.string().max(200).optional() }).strict());
    const supabase = await createClient();
    const membership = await requireMembership(supabase, householdId);
    const allowed = await may(supabase, householdId, "conversation.text");
    if (!allowed.allowed) return { about: null, near: [], anytime: [] };
    const t = await translatorFor(preferencesOf(membership.locale, membership.household.timezone).language);
    return homeTalkStarters(supabase, membership, { from: appPath(from), t });
  })(request);
}

export const dynamic = "force-dynamic";
