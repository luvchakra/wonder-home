import { z } from "zod";

import type { MembershipLocale } from "../i18n/preferences";
import { dateTimeFormat } from "../lib/intl";

/**
 * Shared identity contracts (story 01-001).
 *
 * One schema per concept, used by the API route, the domain service and the
 * client form alike — so validation cannot drift between the surface a person
 * sees and the rule the server actually enforces.
 */

/** Each field names itself in its own message — a shared "is required" leaves a two-field form unable to say which one. */
const householdNameSchema = z
  .string()
  .trim()
  .min(1, { error: "Enter a name for your household." })
  .max(80, { error: "Keep the household name to 80 characters or fewer." });

const displayNameSchema = z
  .string()
  .trim()
  .min(1, { error: "Tell us what to call you." })
  .max(80, { error: "Keep your name to 80 characters or fewer." });

/**
 * IANA zone. Validated against the runtime's own tz database rather than a
 * hand-kept list, so it stays correct as zones change.
 */
export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => {
      try {
        dateTimeFormat("en-US", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    },
    { error: "must be a valid IANA time zone, e.g. Asia/Kolkata" },
  );

export const createHouseholdSchema = z.object({
  householdName: householdNameSchema,
  displayName: displayNameSchema,
  timezone: timezoneSchema.default("Asia/Kolkata"),
});

export type CreateHouseholdInput = z.infer<typeof createHouseholdSchema>;

export const MEMBER_TYPES = ["adult", "child", "helper"] as const;
export const HOUSEHOLD_ROLES = ["head", "administrator", "adult", "child", "helper"] as const;

export type MemberType = (typeof MEMBER_TYPES)[number];
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export type Household = {
  id: string;
  name: string;
  timezone: string;
  status: "active" | "suspended" | "closed";
  ownerMemberId: string | null;
  /** Who every other member's `relationship` is described relative to — distinct from `ownerMemberId`, which is about who administers the household, not whose perspective the family's story is told from. Null until an Admin sets one. */
  keyMemberId: string | null;
};

export type HouseholdMembership = {
  household: Household;
  memberId: string;
  displayName: string;
  /** Their nickname when the household calls them by it, else null (greetings use it). */
  preferredName?: string | null;
  memberType: MemberType;
  /** ISO date, when known. Drives the age band; never stored as an age. */
  dateOfBirth?: string | null;
  roles: HouseholdRole[];
  /** When this person first signed in to this household; null until they have. */
  firstSeenAt?: string | null;
  /** When they most recently became head or administrator; null if they are neither. */
  adminSince?: string | null;
  /** Language, region, currency, time and units — the household's and this person's own (story 22-002). */
  locale?: MembershipLocale;
  /** Their own photo's storage path in Family, read with the membership so the header needs no second query. */
  avatarPath?: string | null;
};
