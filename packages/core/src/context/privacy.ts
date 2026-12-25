import type { ContentClass, ContextCandidate } from "../ai/privacy";
import { freshnessQualifier } from "./freshness";
import type { ContextScope, HouseholdContextItem, PrivacyClass } from "./types";

/**
 * The context engine's side of the model boundary (Wave 1 §9).
 *
 *   Authenticate → household scope → RLS / authorized read → privacy scope
 *   → purpose + relevance → minimise → pseudonymise → provider
 *
 * Authentication and RLS happen before anything reaches this file: every
 * read went through the member's own client. What this adds is the second
 * line, applied to the derived items themselves, so that a read that ever
 * returned too much — a new adapter, a policy regression — still cannot
 * hand it to a model:
 *
 *  - an item from any other household is dropped, whatever its content;
 *  - money needs `finance.view`, health needs `health.manage`;
 *  - a health item is only ever its subject's, or the subject's guardian's —
 *    never a household administrator's by virtue of being one. One shared with
 *    the whole household shares when the person is unavailable (the calendar
 *    says that), never the item; only "People I choose" lets a reader further.
 *
 * Minimisation and pseudonymisation stay where they are, in `ai/privacy.ts`'s
 * consent gate: this file prepares candidates for it and never bypasses it.
 */

export type WithheldItem = { id: string; reason: "other_household" | "permission" | "health_scope" | "event_visibility" | "homesend_sender" };

export function filterForViewer(
  items: readonly HouseholdContextItem[],
  scope: ContextScope,
): { items: HouseholdContextItem[]; withheld: WithheldItem[] } {
  const viewer = scope.viewer;
  const may = (permission: string) => viewer.permissions.includes(permission);
  const guarded = new Set(viewer.guardianOf);
  const kept: HouseholdContextItem[] = [];
  const withheld: WithheldItem[] = [];

  for (const item of items) {
    if (item.householdId !== scope.householdId) {
      withheld.push({ id: item.id, reason: "other_household" });
      continue;
    }
    if (item.privacyClass === "financial" && !may("finance.view")) {
      withheld.push({ id: item.id, reason: "permission" });
      continue;
    }
    if (item.entityType === "event" && !maySeeEvent(item, viewer.memberId)) {
      withheld.push({ id: item.id, reason: "event_visibility" });
      continue;
    }
    if (item.entityType === "homesend_item" && !maySeeHomeSend(item, viewer)) {
      withheld.push({ id: item.id, reason: "homesend_sender" });
      continue;
    }
    if (item.privacyClass === "health") {
      if (!may("health.manage")) {
        withheld.push({ id: item.id, reason: "permission" });
        continue;
      }
      if ((item.healthScope === "private" || item.healthScope === "household_operational") && !item.subjectMemberIds.every((subject) => subject === viewer.memberId || guarded.has(subject))) {
        withheld.push({ id: item.id, reason: "health_scope" });
        continue;
      }
    }
    kept.push(item);
  }

  return { items: kept, withheld };
}

/**
 * Who an event is for, as `wh.may_see_event` decides it in the database: everyone, its owner, or those taking part.
 * An Admin sees no more. A live read is already held to it by RLS; the context store is read without RLS, so here is
 * where a private event is kept from everyone else (found 2026-12-24).
 */
export function maySeeEvent(item: Pick<HouseholdContextItem, "attributes" | "subjectMemberIds">, memberId: string): boolean {
  const { visibility, ownerMemberId } = item.attributes;
  if (visibility === undefined || visibility === "household") return true;
  if (typeof ownerMemberId === "string" && ownerMemberId === memberId) return true;
  return visibility === "participants" && item.subjectMemberIds.includes(memberId);
}

/**
 * What was sent to HomeSend, as its own table's policy decides it (HOME-25): a grown-up sees the household's, a
 * househelper or a child only what they sent. The context store is read without RLS, so it is held to it here too.
 */
export function maySeeHomeSend(item: Pick<HouseholdContextItem, "subjectMemberIds">, viewer: { memberId: string; tone: "adult" | "child" | "helper" }): boolean {
  return viewer.tone === "adult" || item.subjectMemberIds.includes(viewer.memberId);
}

/** The consent gate's class for a privacy class. `private` is somebody's own business: the strictest non-credential class. */
export function contentClassFor(privacyClass: PrivacyClass): ContentClass {
  return privacyClass === "private" ? "private_message" : privacyClass;
}

/**
 * Items as the consent gate's candidates. The candidate id is an opaque
 * sequence number — a row id never travels with a fact — and a stale fact
 * says so in its own words, so a model cannot repeat it as certain.
 */
export function toCandidates(
  items: readonly HouseholdContextItem[],
  relevant: (item: HouseholdContextItem) => boolean = () => true,
): ContextCandidate[] {
  return items.map((item, index) => ({
    id: `fact-${index + 1}`,
    contentClass: contentClassFor(item.privacyClass),
    need: item.need,
    text: `${item.summary.replace(/\.$/, "")}${freshnessQualifier(item)}.`.replace(/\.\.$/, "."),
    subjects: item.subjectMemberIds,
    relevant: relevant(item),
  }));
}
