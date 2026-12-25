import { z } from "zod";

import { requireUser } from "@wonderhome/core/api/auth";
import { ApiError } from "@wonderhome/core/api/errors";
import { supabaseIdempotencyStore } from "@wonderhome/core/api/idempotency";
import { parseQuery } from "@wonderhome/core/api/query";
import { defineRoute } from "@wonderhome/core/api/route";
import { currentSessionId, listMessages, searchMessages } from "@wonderhome/core/conversation/repository";
import { createAdminClient } from "@wonderhome/core/db/admin";
import { createClient } from "@wonderhome/core/db/server";
import { recordChannelEvent } from "@wonderhome/core/hometalk/channel-events";
import { toHomeTalkResponse, type TurnReply } from "@wonderhome/core/hometalk/contract";
import { requireMembership } from "@wonderhome/core/identity/households";

import { bodySchema, homeTalkTurn } from "@/app/_lib/hometalk-turn";
import { asReplyStream, wantsReplyStream } from "@/app/_lib/reply-stream";

/**
 * The conversation route: the web and PWA door into HomeTalk. The turn
 * itself lives in `@/app/_lib/hometalk-turn` — the one gateway every channel
 * goes through — and this route only authenticates the session and keeps a
 * retried request from running twice.
 */

type Params = { params: Promise<{ householdId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { householdId } = await params;

  return defineRoute({ authenticate: requireUser }, async () => {
    const supabase = await createClient();
    const membership = await requireMembership(supabase, householdId);

    // `?q=` searches the member's own conversations instead of listing the
    // open one: what the search box in HomeTalk's header reads.
    const { q: query } = parseQuery(request, z.object({ q: z.string().trim().min(1).max(200).optional() }).strict());
    if (query !== undefined) {
      const matches = await searchMessages(supabase, { householdId, memberId: membership.memberId, query });
      return { matches: matches.map((match) => ({ id: match.id, role: match.role, text: match.content, at: match.createdAt.toISOString() })) };
    }

    const sessionId = await currentSessionId(supabase, householdId, membership.memberId);
    if (!sessionId) return { sessionId: null, messages: [] };

    return { sessionId, messages: await listMessages(supabase, householdId, sessionId) };
  })(request);
}

export async function POST(request: Request, { params }: Params) {
  const { householdId } = await params;

  // The screen asks for the reply as it is written (14-057); every other caller gets the one JSON answer. The turn is
  // the same either way, refusals and replayed retries included: the stream's last line is that JSON answer.
  if (wantsReplyStream(request)) return asReplyStream((onWords) => turnRoute(householdId, onWords)(request));
  return turnRoute(householdId)(request);
}

function turnRoute(householdId: string, onWords?: (text: string) => void) {
  return defineRoute({
    input: bodySchema,
    authenticate: requireUser,
    // A turn writes messages, may record a proposal and consumes usage, so a
    // retry that reran it would leave the household with two of each. The
    // composer resends the same key, and the recorded response comes back
    // (story 15-005: retry without duplicating the underlying action).
    idempotency: async () => supabaseIdempotencyStore(await createClient(), householdId),
  }, async ({ body }) => {
    const startedAt = Date.now();
    try {
      const result = await homeTalkTurn({ supabase: await createClient(), householdId, body, onWords });
      // The web and PWA are channels too (voice phase 6 observability): one
      // closed-word row per turn, read through the same contract every other
      // channel's answer is. Never what was said.
      const reply = (result as { reply?: TurnReply } | null)?.reply;
      if (reply && "utterance" in body) {
        void recordChannelEvent(createAdminClient(), { channel: "web", householdId, outcome: toHomeTalkResponse("web", reply).status, latencyMs: Date.now() - startedAt });
      }
      return result;
    } catch (thrown) {
      // "Not found" is someone asking of a household they are not in: nothing is written about it.
      const theirs = !(thrown instanceof ApiError && thrown.code === "not_found");
      if (theirs && "utterance" in body) void recordChannelEvent(createAdminClient(), { channel: "web", householdId, outcome: "failed", latencyMs: Date.now() - startedAt });
      throw thrown;
    }
  });
}

export const dynamic = "force-dynamic";
