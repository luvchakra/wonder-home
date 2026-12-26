import type { SupabaseClient } from "@supabase/supabase-js";
import { auditChange } from "../api/audit";
import { amafMarkFrom, type AmafMark } from "../amaf/session";
import { readChoices, type HomeTalkChoices } from "../hometalk/choices";
import { placesFrom, type PlaceSuggestion } from "../homeplaces/service";
import type { PendingClarification } from "./clarify";
import { readFocus, type FocusEntity } from "./references";

import { ApiError } from "../api/errors";
import type { HouseholdIntent } from "./intent";
import { claimFor, isReviewable, reconcileMemory, saysItAnew, reviewPlacementFor, type Memory } from "./memory";
import type { ActionPreview, Proposal } from "./proposal";
import { checkApproval, proposalFingerprint } from "./approval";
import { salienceOf } from "../homebrain/sleep/salience";
import { PROPOSAL_EXPIRY_HOURS } from "./proposal-window";
import { supersedeOlderProposals } from "./proposal-supersede";
import { MOMENT_ACTIONS, momentPayload, readProposalMoment } from "../homebrain/proposal-moment";
import { targetOccurrences } from "../homebrain/proposal-moment-repository";
import { resolveNotifications } from "../notifications/resolve";

/** How long a proposal's card can be approved on screen: 48 hours, then it expires as not done (`proposal-expiry.ts`). A spoken "yes" counts only within the engine's PROPOSAL_TTL_MINUTES. */
const APPROVAL_TTL_MINUTES = PROPOSAL_EXPIRY_HOURS * 60;

/**
 * Reading and writing conversations (module 04).
 *
 * Reads go through the member's own client, so RLS decides what they see.
 * Writes go through the admin client the route hands in — the tables are
 * read-only from a session on purpose, so nothing a browser sends can
 * fabricate a conversation, approve its own proposal, or plant a memory. The
 * route authorizes first; this module assumes it has.
 */

type Row = Record<string, unknown>;

export type ConversationAction = {
  id: string;
  actionType: string;
  status: "proposed" | "approved" | "rejected" | "executed" | "failed" | "expired";
  preview: ActionPreview | null;
  createdAt: Date;
  /**
   * The step ran, and there was nothing to write — the thing was already on
   * record. Read from the executor's own result, so a card never says "Done"
   * about a change that did not happen (Wave 4 §12).
   */
  unchanged?: boolean;
  /**
   * What exactly this proposal would do, hashed (Wave 5 §20). The client
   * sends it back with an approval, and an approval for anything else is
   * refused.
   */
  fingerprint?: string | null;
  /** Set when an approval was refused, and why. Nothing ran. */
  refused?: "expired" | "changed" | "stale";
  /**
   * A child's or helper's request sent to an adult for the final OK
   * (`referral.ts`): who it waits on. Nothing runs until they approve.
   */
  awaitingAdult?: string | null;
};

export type ConversationMessage = {
  id: string;
  role: "member" | "assistant" | "system";
  /** What WonderHome said, as it was validated: always the English an assistant reply was checked in. */
  content: string;
  createdAt: Date;
  action: ConversationAction | null;
  /**
   * How an assistant reply was shown to a person who does not use English
   * (story 22-005): the checked translation, or — when it stayed in English
   * — why. Never a second record of what happened; `content` is that.
   */
  localized?: ReplyShown | null;
  /** Places a HomePlaces answer offered, from its metadata. */
  places?: PlaceSuggestion[] | null;
  /** An Ask me about family question still waiting: the part of the app it fills. */
  amaf?: AmafMark | null;
  /** The answers its question offered to pick (principle 20, `hometalk/choices.ts`). */
  choices?: HomeTalkChoices | null;
  /** A turn whose only effect was asking: its preview card is not shown. */
  questionOnly?: boolean;
};

export type ReplyShown = { language: string; text: string | null; fallback: string | null };

export function replyShownFrom(metadata: unknown): ReplyShown | null {
  const localized = (metadata as { localized?: unknown } | null)?.localized as Record<string, unknown> | undefined;
  if (!localized || typeof localized.language !== "string") return null;
  return {
    language: localized.language,
    text: typeof localized.text === "string" ? localized.text : null,
    fallback: typeof localized.fallback === "string" ? localized.fallback : null,
  };
}

/** The member's open session, created if there is none. */
/**
 * Where a conversation happens (voice phase 5). Household truth is shared
 * across surfaces; what a conversation is waiting on is not — a question the
 * app asked is never answered by something said to Alexa.
 */
export type ConversationSurface = "app" | "alexa" | "whatsapp";

/** The surface a HomeTalk channel talks on: every in-app channel shares the app's conversation. */
export function surfaceForChannel(channel: string | undefined): ConversationSurface {
  return channel === "alexa" ? "alexa" : channel === "whatsapp" ? "whatsapp" : "app";
}

export async function openSession(
  admin: SupabaseClient,
  input: { householdId: string; memberId: string; channel: "text" | "voice"; surface?: ConversationSurface },
): Promise<string> {
  const surface = input.surface ?? "app";
  const { data: existing, error: readError } = await admin
    .from("conversation_sessions")
    .select("id")
    .eq("household_id", input.householdId)
    .eq("member_id", input.memberId)
    .eq("surface", surface)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (readError) throw new Error(`openSession read failed: ${readError.code ?? "unknown"}`);
  if (existing) return existing.id as string;

  const { data, error } = await admin
    .from("conversation_sessions")
    .insert({ household_id: input.householdId, member_id: input.memberId, channel: input.channel, surface, status: "open" })
    .select("id")
    .single();

  if (error) throw new Error(`openSession create failed: ${error.code ?? "unknown"}`);
  return data.id as string;
}

/** The recent history of a session, as the member may see it. */
export async function listMessages(
  supabase: SupabaseClient,
  householdId: string,
  sessionId: string,
  limit = 40,
): Promise<ConversationMessage[]> {
  const [{ data: messages, error }, { data: actions }] = await Promise.all([
    supabase
      .from("conversation_messages")
      .select("id, role, content, created_at, metadata")
      .eq("household_id", householdId)
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase
      .from("conversation_actions")
      .select("id, message_id, action_type, approval_status, payload, result, created_at, approval_fingerprint")
      .eq("household_id", householdId)
      .eq("session_id", sessionId)
      // Only the actions of the messages shown: a message has at most a
      // proposal and its correction, so the newest few times the page size
      // covers them, however long the conversation has run.
      .order("created_at", { ascending: false })
      .limit(limit * 3),
  ]);

  if (error) throw new Error(`listMessages failed: ${error.code ?? "unknown"}`);

  // Oldest first, so a message's newest action is the one kept.
  const byMessage = new Map<string, ConversationAction>();
  for (const row of [...((actions as Row[] | null) ?? [])].reverse()) {
    if (row.message_id) byMessage.set(row.message_id as string, toAction(row));
  }

  return ((messages as Row[] | null) ?? [])
    .map((row) => ({
      id: row.id as string,
      role: row.role as ConversationMessage["role"],
      content: row.content as string,
      createdAt: new Date(row.created_at as string),
      action: byMessage.get(row.id as string) ?? null,
      localized: row.role === "assistant" ? replyShownFrom(row.metadata) : null,
      places: row.role === "assistant" ? placesFrom(row.metadata) : null,
      amaf: row.role === "assistant" ? amafMarkFrom(row.metadata as Record<string, unknown> | null) : null,
      choices: row.role === "assistant" ? readChoices((row.metadata as { choices?: unknown } | null)?.choices) : null,
      questionOnly: row.role === "assistant" && (row.metadata as { questionOnly?: unknown } | null)?.questionOnly === true,
    }))
    .reverse();
}

/** A message found by searching the member's own conversation. */
export type MessageMatch = { id: string; role: "member" | "assistant"; content: string; createdAt: Date };

/**
 * A search term as an `ilike` pattern: matched anywhere, case-insensitive,
 * with the pattern's own wildcards (`%`, `_`) and its escape character taken
 * literally, so "50%" finds "50%" rather than everything starting "50".
 * Null when there is nothing worth searching for.
 */
export function messageSearchPattern(query: string): string | null {
  const term = query.trim().replace(/\s+/g, " ").slice(0, 100);
  if (term.length < 2) return null;
  return `%${term.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

/**
 * Searches what this member said to WonderHome and what it said back, in
 * every conversation of theirs in this household, newest first. Their own
 * sessions only: a conversation another member shared with the household is
 * theirs to search, not this one's. RLS decides what is readable at all.
 */
export async function searchMessages(
  supabase: SupabaseClient,
  input: { householdId: string; memberId: string; query: string; limit?: number },
): Promise<MessageMatch[]> {
  const pattern = messageSearchPattern(input.query);
  if (!pattern) return [];

  const { data: sessions, error: sessionsError } = await supabase
    .from("conversation_sessions")
    .select("id")
    .eq("household_id", input.householdId)
    .eq("member_id", input.memberId);
  if (sessionsError) throw new Error(`searchMessages failed: ${sessionsError.code ?? "unknown"}`);
  const sessionIds = ((sessions as Row[] | null) ?? []).map((row) => row.id as string);
  if (sessionIds.length === 0) return [];

  const { data, error } = await supabase
    .from("conversation_messages")
    .select("id, role, content, created_at")
    .eq("household_id", input.householdId)
    .in("session_id", sessionIds)
    .in("role", ["member", "assistant"])
    .ilike("content", pattern)
    .order("created_at", { ascending: false })
    .limit(Math.min(input.limit ?? 30, 50));
  if (error) throw new Error(`searchMessages failed: ${error.code ?? "unknown"}`);

  return ((data as Row[] | null) ?? []).map((row) => ({
    id: row.id as string,
    role: row.role as MessageMatch["role"],
    content: row.content as string,
    createdAt: new Date(row.created_at as string),
  }));
}

/**
 * The last few turns of a session, oldest first — what an understanding
 * needs to resolve "actually make it 7" against what was said before.
 * Text and role only; the caller minimises and pseudonymises before any of
 * it leaves the server.
 */
export async function recentTurns(
  admin: SupabaseClient,
  sessionId: string,
  limit = 6,
): Promise<{ role: "member" | "assistant"; text: string }[]> {
  const { data } = await admin
    .from("conversation_messages")
    .select("role, content")
    .eq("session_id", sessionId)
    .in("role", ["member", "assistant"])
    .order("created_at", { ascending: false })
    .limit(limit);

  return (((data as Row[] | null) ?? []) as { role: "member" | "assistant"; content: string }[])
    .map((row) => ({ role: row.role, text: row.content }))
    .reverse();
}

/**
 * What HomeTalk actually did in this session recently, newest first — what
 * "No, I meant Manan" corrects once nothing is waiting for a yes (Wave 4
 * §9). Several, because one request can do several things: "not milk,
 * almond milk" corrects the add, not the reminder made after it. Carries
 * the executor's own result, so an undo takes back exactly the row written.
 */
export async function recentExecutedActions(
  admin: SupabaseClient,
  input: { sessionId: string; since: Date; limit?: number },
): Promise<{ id: string; actionType: string; outcomeKey: string | null; parameters: Record<string, unknown>; result: Record<string, unknown>; at: Date }[]> {
  const { data } = await admin
    .from("conversation_actions")
    .select("id, action_type, outcome_key, payload, result, created_at, updated_at")
    .eq("session_id", input.sessionId)
    .eq("approval_status", "executed")
    .gte("updated_at", input.since.toISOString())
    .order("updated_at", { ascending: false })
    .limit(input.limit ?? 5);

  return ((data as Row[] | null) ?? []).map((row) => {
    const payload = (row.payload as Row | null) ?? {};
    return {
      id: row.id as string,
      actionType: row.action_type as string,
      outcomeKey: (row.outcome_key as string | null) ?? null,
      parameters: (payload.parameters as Record<string, unknown> | undefined) ?? {},
      result: (row.result as Record<string, unknown> | null) ?? {},
      at: new Date(row.updated_at as string),
    };
  });
}

/**
 * What the last few assistant turns were about (Wave 4 §8, §16), newest
 * first — the focus each turn wrote on its own message. Read by a turn that
 * says "that" or "them"; a turn that names things never reads it.
 */
export async function recentFocus(admin: SupabaseClient, sessionId: string, limit = 4): Promise<FocusEntity[]> {
  const { data } = await admin
    .from("conversation_messages")
    .select("metadata, created_at")
    .eq("session_id", sessionId)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(limit);

  return ((data as Row[] | null) ?? []).flatMap((row) => readFocus((row.metadata as Row | null)?.focus));
}

/**
 * The metadata of WonderHome's last reply in this session, when it came
 * after `since` — what a follow-up is read together with (HomePlaces: the
 * place request the last reply was about). Null when there is none that
 * recent: an old answer is not what a new short request leans on.
 */
export async function lastReplyMetadata(admin: SupabaseClient, sessionId: string, since: Date): Promise<Record<string, unknown> | null> {
  const { data } = await admin
    .from("conversation_messages")
    .select("metadata, created_at")
    .eq("session_id", sessionId)
    .eq("role", "assistant")
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(1);
  const row = ((data as Row[] | null) ?? [])[0];
  return (row?.metadata as Record<string, unknown> | null | undefined) ?? null;
}

/**
 * The question WonderHome asked last, if the last thing it said was one.
 *
 * Stored on the assistant message that asked it rather than in a table of
 * its own: a clarification only matters until the next turn answers it, so
 * it belongs to the message, and reading it back is one query the turn was
 * making anyway.
 *
 * Deliberately only the *last* message. A question two turns ago has been
 * overtaken by whatever happened since, and treating it as still open is
 * how an assistant ends up answering something nobody is asking any more.
 */
export async function pendingClarification(
  admin: SupabaseClient,
  sessionId: string,
): Promise<PendingClarification | null> {
  const { data } = await admin
    .from("conversation_messages")
    .select("role, metadata")
    .eq("session_id", sessionId)
    .in("role", ["member", "assistant"])
    .order("created_at", { ascending: false })
    .limit(1);

  const row = ((data as Row[] | null) ?? [])[0];
  if (!row || row.role !== "assistant") return null;

  const clarify = (row.metadata as Record<string, unknown> | null)?.clarify;
  return clarify ? (clarify as PendingClarification) : null;
}

/** A recorded proposal, with enough of what was asked to carry it out once approved. */
export async function loadAction(
  admin: SupabaseClient,
  input: { householdId: string; actionId: string },
): Promise<{ id: string; actionType: string; outcomeKey: string | null; parameters: Record<string, unknown>; status: ConversationAction["status"]; preview: ActionPreview | null; sessionId: string | null } | null> {
  const { data } = await admin
    .from("conversation_actions")
    .select("id, session_id, action_type, outcome_key, payload, approval_status")
    .eq("id", input.actionId)
    .eq("household_id", input.householdId)
    .maybeSingle();

  if (!data) return null;
  const payload = (data.payload as Row | null) ?? {};
  return {
    id: data.id as string,
    actionType: data.action_type as string,
    outcomeKey: (data.outcome_key as string | null) ?? null,
    parameters: ((payload.parameters as Record<string, unknown> | undefined) ?? {}),
    status: data.approval_status as ConversationAction["status"],
    preview: (payload.preview as ActionPreview | null | undefined) ?? null,
    sessionId: (data.session_id as string | null) ?? null,
  };
}

/** Who a carried-out action was for, and how it arrived — for the household's audit trail. */
export type ActionAudit = {
  householdId: string;
  actorMemberId: string;
  actionType: string;
  /** The channel the turn came through: "web", or a HomeTalk gateway channel ("alexa", "gemini_voice"). */
  source: string;
  modality: "text" | "voice";
};

/**
 * What happened when a proposal was carried out — or why it was not.
 *
 * A change that actually happened is also written to the household's audit
 * trail with the channel it came through (test spec DATA-005): "added milk"
 * said to Alexa is told apart from the same words typed in the app.
 */
export async function markActionResult(
  admin: SupabaseClient,
  input: { actionId: string; status: "executed" | "failed"; result: Record<string, unknown>; audit?: ActionAudit },
): Promise<void> {
  const { error } = await admin
    .from("conversation_actions")
    .update({ approval_status: input.status, result: input.result, updated_at: new Date().toISOString() })
    .eq("id", input.actionId);

  if (error) throw new Error(`markActionResult failed: ${error.code ?? "unknown"}`);
  // "Already on the list" ran and changed nothing: not a change to audit.
  if (input.status === "executed" && input.audit && !unchangedResult(input.result)) {
    await auditChange({
      householdId: input.audit.householdId,
      actorMemberId: input.audit.actorMemberId,
      eventType: "hometalk.executed",
      targetTable: "conversation_actions",
      targetId: input.actionId,
      metadata: { action: input.audit.actionType, source: input.audit.source, modality: input.audit.modality },
    });
  }
}

/** The member's most recent open session on a surface — the app's, unless said otherwise. */
export async function currentSessionId(
  supabase: SupabaseClient,
  householdId: string,
  memberId: string,
  surface: ConversationSurface = "app",
): Promise<string | null> {
  const { data } = await supabase
    .from("conversation_sessions")
    .select("id")
    .eq("household_id", householdId)
    .eq("member_id", memberId)
    .eq("surface", surface)
    .eq("status", "open")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** The latest proposal in a session still waiting for a decision. */
export async function pendingAction(
  admin: SupabaseClient,
  sessionId: string,
): Promise<{ id: string; summary: string; createdAt: Date } | null> {
  const { data } = await admin
    .from("conversation_actions")
    .select("id, payload, created_at")
    .eq("session_id", sessionId)
    .eq("approval_status", "proposed")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  const payload = (data.payload as Row | null) ?? {};
  const preview = payload.preview as ActionPreview | undefined;
  return { id: data.id as string, summary: preview?.summary ?? "that", createdAt: new Date(data.created_at as string) };
}

/**
 * Every proposal in this conversation still waiting for a yes, newest
 * first — more than one when a request had several parts (Wave 4 §10), so
 * a bare "yes" can ask which rather than approve only the newest.
 */
export async function openProposals(
  admin: SupabaseClient,
  sessionId: string,
  since: Date,
): Promise<{ id: string; summary: string; createdAt: Date }[]> {
  const { data } = await admin
    .from("conversation_actions")
    .select("id, payload, created_at")
    .eq("session_id", sessionId)
    .eq("approval_status", "proposed")
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(5);

  return ((data as Row[] | null) ?? []).map((row) => {
    const preview = ((row.payload as Row | null) ?? {}).preview as ActionPreview | undefined;
    return { id: row.id as string, summary: preview?.summary ?? "that", createdAt: new Date(row.created_at as string) };
  });
}

/**
 * The last thing this conversation proposed or did, as it was recorded —
 * what HomeBrain's "why?" answers cite (Wave 2 §10). The reason is the one
 * written into the preview when it was proposed, and the failure is the one
 * the executor reported; nothing here is reconstructed after the fact.
 */
export async function latestAction(
  admin: SupabaseClient,
  sessionId: string,
): Promise<{ summary: string | null; actionType: string; status: string; kind: string | null; because: string | null; failure: string | null } | null> {
  const { data } = await admin
    .from("conversation_actions")
    .select("action_type, approval_status, payload, result")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;
  const payload = (data.payload as Row | null) ?? {};
  const preview = payload.preview as ActionPreview | null | undefined;
  const result = (data.result as Row | null) ?? {};
  return {
    summary: preview?.summary ?? null,
    actionType: data.action_type as string,
    status: data.approval_status as string,
    kind: typeof payload.kind === "string" ? payload.kind : null,
    because: preview?.because ?? null,
    failure: typeof result.reason === "string" ? result.reason : null,
  };
}

/**
 * Undoing the last thing a member said, so it can be said again differently
 * (story 04-003's "actually" — as a structural edit rather than a new turn).
 *
 * Only the household's own most recent member message may be edited, and
 * only while nothing has come of it yet: this deletes that message and
 * whatever followed it in the session (ordinarily one assistant reply, and
 * the proposal it may have recorded), so the edited turn regenerates a
 * fresh reply rather than appending a second answer to a question that no
 * longer exists. A proposal already approved or executed is a thing that
 * happened, not a draft, and refuses the edit outright — undo is a
 * different, explicit action from this one.
 */
export async function beginEditMessage(
  admin: SupabaseClient,
  input: { householdId: string; sessionId: string; messageId: string },
): Promise<void> {
  const { data: target, error: targetError } = await admin
    .from("conversation_messages")
    .select("id, role, created_at")
    .eq("id", input.messageId)
    .eq("household_id", input.householdId)
    .eq("session_id", input.sessionId)
    .maybeSingle();

  if (targetError) throw new Error(`beginEditMessage read failed: ${targetError.code ?? "unknown"}`);
  if (!target || target.role !== "member") {
    throw ApiError.notFound("That message is not there to edit.");
  }

  const { data: after, error: afterError } = await admin
    .from("conversation_messages")
    .select("id, role")
    .eq("session_id", input.sessionId)
    .gt("created_at", target.created_at as string)
    .order("created_at", { ascending: true });

  if (afterError) throw new Error(`beginEditMessage read failed: ${afterError.code ?? "unknown"}`);
  const following = (after as Row[] | null) ?? [];

  if (following.some((row) => row.role === "member")) {
    throw ApiError.badRequest("That is no longer the last thing you said, so it cannot be edited.");
  }

  const toRemove = [target.id as string, ...following.map((row) => row.id as string)];

  const { data: actions, error: actionsError } = await admin
    .from("conversation_actions")
    .select("id, approval_status")
    .in("message_id", toRemove);

  if (actionsError) throw new Error(`beginEditMessage read failed: ${actionsError.code ?? "unknown"}`);
  if ((actions as Row[] | null)?.some((row) => row.approval_status === "approved" || row.approval_status === "executed")) {
    throw ApiError.badRequest("I already did something because of that, so it cannot be edited. Send a new message instead.");
  }

  const { error: deleteActionsError } = await admin.from("conversation_actions").delete().in("message_id", toRemove);
  if (deleteActionsError) throw new Error(`beginEditMessage delete failed: ${deleteActionsError.code ?? "unknown"}`);

  const { error: deleteMessagesError } = await admin.from("conversation_messages").delete().in("id", toRemove);
  if (deleteMessagesError) throw new Error(`beginEditMessage delete failed: ${deleteMessagesError.code ?? "unknown"}`);
}

export async function recordMessage(
  admin: SupabaseClient,
  input: {
    householdId: string;
    sessionId: string;
    role: "member" | "assistant";
    content: string;
    transcriptConfidence?: number;
    metadata?: Record<string, unknown>;
  },
): Promise<string> {
  const { data, error } = await admin
    .from("conversation_messages")
    .insert({
      household_id: input.householdId,
      session_id: input.sessionId,
      role: input.role,
      content: input.content,
      transcript_confidence: input.transcriptConfidence ?? null,
      metadata: input.metadata ?? {},
    })
    .select("id")
    .single();

  if (error) throw new Error(`recordMessage failed: ${error.code ?? "unknown"}`);
  return data.id as string;
}

/** Writes a proposal down so a later "yes" has something to refer to. */
export async function recordProposal(
  admin: SupabaseClient,
  input: {
    householdId: string;
    sessionId: string;
    messageId: string;
    intent: HouseholdIntent;
    proposal: Proposal;
    /** The household's clock, so a proposal about one moment records when it stops mattering. */
    timezone?: string;
    now?: Date;
  },
): Promise<ConversationAction> {
  const preview = "preview" in input.proposal ? input.proposal.preview : null;
  const status: ConversationAction["status"] =
    input.proposal.kind === "executed" ? "executed" : input.proposal.kind === "refused" ? "rejected" : "proposed";
  // When it stops mattering (owner, 2026-11-23): HomeBrain reads the moment from the words and the calendar.
  let moment: Record<string, unknown> = {};
  if (status === "proposed" && input.timezone && MOMENT_ACTIONS.has(input.intent.action)) {
    const now = input.now ?? new Date();
    const what = String(input.intent.parameters.what ?? input.intent.parameters.title ?? "");
    const occurrences = await targetOccurrences(admin, input.householdId, what, now, input.timezone);
    moment = momentPayload(readProposalMoment({ actionType: input.intent.action, parameters: input.intent.parameters, utterance: input.intent.utterance, at: now, timezone: input.timezone, occurrences }));
  }

  const { data, error } = await admin
    .from("conversation_actions")
    .insert({
      household_id: input.householdId,
      session_id: input.sessionId,
      message_id: input.messageId,
      action_type: input.intent.action,
      outcome_key: input.intent.target.reference ?? null,
      payload: { preview, parameters: input.intent.parameters, kind: input.proposal.kind, ...moment },
      approval_status: status,
      approval_fingerprint: proposalFingerprint({ actionType: input.intent.action, outcomeKey: input.intent.target.reference ?? null, parameters: input.intent.parameters }),
    })
    .select("id, action_type, approval_status, payload, created_at, approval_fingerprint")
    .single();

  if (error) throw new Error(`recordProposal failed: ${error.code ?? "unknown"}`);
  // A newer proposal for the same thing replaces the older one still waiting (owner, 2026-11-22).
  if (status === "proposed") {
    await supersedeOlderProposals(admin, {
      id: (data as Row).id as string,
      household_id: input.householdId,
      session_id: input.sessionId,
      action_type: input.intent.action,
      outcome_key: input.intent.target.reference ?? null,
      payload: ((data as Row).payload as Record<string, unknown> | null) ?? null,
    });
  }
  return toAction(data as Row);
}

/**
 * A person's decision on a proposal. Only ever from proposed.
 *
 * An approval binds to the exact proposal (Wave 5 §20). It is honoured only
 * inside the proposal's time limit, while the stored proposal still matches
 * its fingerprint, and — when the client says what it showed — only for
 * that version. Otherwise the proposal is closed as expired, and the action
 * comes back with `refused` set, so nothing runs and a new approval is
 * asked for.
 */
export async function decideAction(
  admin: SupabaseClient,
  input: { householdId: string; actionId: string; memberId: string; decision: "approved" | "rejected"; seen?: string | null; now?: Date; ttlMinutes?: number },
): Promise<ConversationAction | null> {
  if (input.decision === "approved") {
    const { data: row } = await admin
      .from("conversation_actions")
      .select("action_type, outcome_key, payload, approval_status, approval_fingerprint, created_at")
      .eq("id", input.actionId)
      .eq("household_id", input.householdId)
      .maybeSingle();
    if (!row || row.approval_status !== "proposed") return null;
    const payload = (row.payload as Row | null) ?? {};
    const check = checkApproval({
      stored: {
        actionType: row.action_type as string,
        outcomeKey: (row.outcome_key as string | null) ?? null,
        parameters: (payload.parameters as Record<string, unknown> | undefined) ?? {},
        fingerprint: (row.approval_fingerprint as string | null) ?? null,
        createdAt: new Date(row.created_at as string),
      },
      seen: input.seen ?? null,
      now: input.now ?? new Date(),
      ttlMinutes: input.ttlMinutes ?? APPROVAL_TTL_MINUTES,
    });
    if (!check.ok) {
      const { data: closed } = await admin
        .from("conversation_actions")
        .update({ approval_status: "expired", decided_by_member_id: input.memberId, decided_at: new Date().toISOString(), result: { reason: `approval_${check.reason}` } })
        .eq("id", input.actionId)
        .eq("household_id", input.householdId)
        .eq("approval_status", "proposed")
        .select("id, action_type, approval_status, payload, created_at, approval_fingerprint")
        .maybeSingle();
      if (closed) await resolveNotifications(admin, { householdId: input.householdId, sourceType: "approval", sourceIds: [input.actionId] }, "expired");
      return closed ? { ...toAction(closed as Row), refused: check.reason } : null;
    }
  }

  const { data, error } = await admin
    .from("conversation_actions")
    .update({
      approval_status: input.decision,
      decided_by_member_id: input.memberId,
      decided_at: new Date().toISOString(),
    })
    .eq("id", input.actionId)
    .eq("household_id", input.householdId)
    .eq("approval_status", "proposed")
    .select("id, action_type, approval_status, payload, created_at, approval_fingerprint")
    .maybeSingle();

  if (error) throw new Error(`decideAction failed: ${error.code ?? "unknown"}`);
  // Decided, by anyone, anywhere: its waiting reminder clears at once (owner, 2026-11-22).
  if (data) await resolveNotifications(admin, { householdId: input.householdId, sourceType: "approval", sourceIds: [input.actionId] }, "decided");
  return data ? toAction(data as Row) : null;
}

/**
 * Remembers something a person stated, reconciled against what is already
 * believed. A confirmed fact is never quietly replaced.
 *
 * Every belief HomeTalk learns also becomes a HomeBrain Review item (Wave 2
 * §8, §9), linked by `memory_id`, so the household can see it, confirm it,
 * correct it or remove it — and a change of mind ("actually Asmi is okay
 * with mushrooms now") marks the old item corrected, with who said so, in
 * the same history Review's own corrections write to. Written with the
 * admin client: the review tables are read-only to members by design, and
 * this runs only after the turn's own authorization.
 */
export async function remember(
  admin: SupabaseClient,
  householdId: string,
  memory: Memory,
  statedBy?: { memberId: string; displayName: string },
): Promise<void> {
  // The same key about two different people is two beliefs: Manan's food
  // is never a correction of Asmi's.
  const lookup = admin
    .from("memories")
    .select("id, scope, member_id, category, key, value, source_type, source_id, confidence, status")
    .eq("household_id", householdId)
    .eq("key", memory.key);
  const { data: sameKey } = await (memory.memberId ? lookup.eq("member_id", memory.memberId) : lookup.is("member_id", null))
    .in("status", ["learned", "confirmed"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // "She's fine with garlic now, only no onion" speaks to all of "doesn't eat onion or garlic": it takes its place, though a
  // free sentence has a key of its own. Kept side by side, the two were read out as records that disagree (2026-12-25).
  let existingRow = sameKey;
  if (!existingRow && memory.category === "preference") {
    const candidates = admin
      .from("memories")
      .select("id, scope, member_id, category, key, value, source_type, source_id, confidence, status")
      .eq("household_id", householdId)
      .eq("category", "preference");
    const { data: rows } = await (memory.memberId ? candidates.eq("member_id", memory.memberId) : candidates.is("member_id", null))
      .in("status", ["learned", "confirmed"])
      .order("created_at", { ascending: false })
      .limit(50);
    existingRow = (rows ?? []).find((row) => saysItAnew(memory.value, row.value)) ?? null;
  }

  const existing: (Memory & { id: string }) | null = existingRow
    ? {
        id: existingRow.id as string,
        scope: existingRow.scope as Memory["scope"],
        memberId: (existingRow.member_id as string | null) ?? null,
        category: existingRow.category as Memory["category"],
        key: existingRow.key as string,
        value: existingRow.value as Record<string, unknown>,
        sourceType: existingRow.source_type as Memory["sourceType"],
        sourceId: (existingRow.source_id as string | null) ?? null,
        confidence: Number(existingRow.confidence),
        status: existingRow.status as Memory["status"],
      }
    : null;

  const update = reconcileMemory(existing, memory, { statedByMember: true });
  if (update.kind === "unchanged" || update.kind === "needs_review") return;

  if (update.kind === "supersede" && existing) {
    await admin.from("memories").update({ status: "superseded" }).eq("id", existing.id);
  }

  const { data: inserted, error } = await admin
    .from("memories")
    .insert({
      household_id: householdId,
      scope: update.memory.scope,
      member_id: update.memory.memberId,
      category: update.memory.category,
      key: update.memory.key,
      value: update.memory.value,
      source_type: update.memory.sourceType,
      source_id: update.memory.sourceId,
      confidence: update.memory.confidence,
      status: update.memory.status,
      // How much it matters, tagged as it is written (HomeBrain Sleep); each night tags it again with who it is about.
      salience: salienceOf(update.memory),
    })
    .select("id")
    .single();
  if (error || !inserted) throw new Error(`remember failed: ${error?.code ?? "unknown"}`);

  if (!isReviewable(update.memory)) return;

  const now = new Date().toISOString();
  const claim = claimFor(update.memory);
  const placement = reviewPlacementFor(update.memory);

  // What it replaces, in Review: retired as corrected, never deleted.
  let replaced: { id: string; claim: string; status: string } | null = null;
  if (update.kind === "supersede" && existing) {
    const { data: previous } = await admin
      .from("certification_items")
      .select("id, claim, status")
      .eq("household_id", householdId)
      .eq("memory_id", existing.id)
      .in("status", ["learned", "confirmed", "needs_review"])
      .limit(1)
      .maybeSingle();
    if (previous) {
      replaced = { id: previous.id as string, claim: previous.claim as string, status: previous.status as string };
      await admin
        .from("certification_items")
        .update({ status: "corrected", last_reviewed_at: now, last_reviewed_by: statedBy?.memberId ?? null })
        .eq("id", replaced.id);
    }
  }

  const { error: itemError } = await admin.from("certification_items").insert({
    household_id: householdId,
    memory_id: inserted.id as string,
    category: placement.category,
    claim,
    scope: update.memory.scope,
    member_id: update.memory.memberId,
    source_type: update.memory.sourceType,
    source_detail: statedBy ? `told by ${statedBy.displayName}` : null,
    status: update.memory.status === "confirmed" ? "confirmed" : "learned",
    risk_level: placement.risk,
  });
  if (itemError) throw new Error(`remember review item failed: ${itemError.code ?? "unknown"}`);

  if (replaced && statedBy) {
    await admin.from("certification_reviews").insert({
      household_id: householdId,
      item_id: replaced.id,
      reviewer_member_id: statedBy.memberId,
      decision: "corrected",
      previous_value: { claim: replaced.claim, status: replaced.status },
      new_value: { claim, status: update.memory.status === "confirmed" ? "confirmed" : "learned" },
      note: "Corrected in HomeTalk.",
    });
  }
}

function toAction(row: Row): ConversationAction {
  const payload = (row.payload as Row | null) ?? {};
  return {
    id: row.id as string,
    actionType: row.action_type as string,
    status: row.approval_status as ConversationAction["status"],
    preview: (payload.preview as ActionPreview | null) ?? null,
    createdAt: new Date(row.created_at as string),
    fingerprint: (row.approval_fingerprint as string | null | undefined) ?? null,
    ...(unchangedResult(row.result) ? { unchanged: true } : {}),
    ...(payload.referral && typeof (payload.referral as Row).approverName === "string" ? { awaitingAdult: (payload.referral as Row).approverName as string } : {}),
  };
}

/** Whether an executor's result says nothing was written — "already on the list". */
export function unchangedResult(result: unknown): boolean {
  return Boolean(result && typeof result === "object" && (result as Row).alreadyTracked === true);
}
