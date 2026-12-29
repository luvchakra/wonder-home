import { PRIMARY_NAVIGATION } from "../navigation/primary-navigation";
import type { SecondaryNavKey } from "../navigation/secondary-navigation";

/**
 * Feedback about WonderHome itself (story 16-015, the owner 2026-12-23): what
 * a member can say, which part of the app it is about, and where the team has
 * got to with it. The same lists are the database's own checks
 * (`20261223110000_app_feedback.sql`, kinds since `20261229090000_feedback_complaints.sql`).
 */
export const FEEDBACK_KINDS = ["feature", "idea", "issue", "complaint", "comment"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** `new` is untouched, and the only one its writer may still edit. */
export const FEEDBACK_STATUSES = ["new", "reviewing", "planned", "done", "declined"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_MIN = 3;
export const FEEDBACK_MAX = 2000;

const AREAS_OF_THE_APP = [
  "app",
  "home",
  "calendar",
  "ai",
  "family",
  "school",
  "chat",
  "househelper",
  "responsibilities",
  "groceries",
  "meals",
  "bills",
  "upkeep",
  "health",
  "certification",
  "homesend",
  "places",
  "notifications",
  "settings",
] as const;
export type FeedbackArea = (typeof AREAS_OF_THE_APP)[number];
export const FEEDBACK_AREAS: readonly FeedbackArea[] = AREAS_OF_THE_APP;

const ALWAYS = new Set<string>(["app", "notifications", ...PRIMARY_NAVIGATION.map((item) => item.key)]);

/** The parts of the app this person is offered: never one they have not got (a child is not asked about Bills). */
export function feedbackAreasFor(offered: readonly SecondaryNavKey[]): FeedbackArea[] {
  return FEEDBACK_AREAS.filter((area) => ALWAYS.has(area) || (offered as readonly string[]).includes(area));
}

/** An area's catalog key, so it reads exactly as the menu names it. */
export function feedbackAreaKey(area: FeedbackArea) {
  if (area === "app") return "feedback.area.app" as const;
  if (area === "home" || area === "calendar" || area === "ai" || area === "family") return `nav.${area}` as const;
  return `nav.item.${area}` as const;
}

/** The words as they are kept: one kind of line break, no space around them. Null when too short or too long. */
export function feedbackMessage(raw: string): string | null {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  return text.length >= FEEDBACK_MIN && text.length <= FEEDBACK_MAX ? text : null;
}
