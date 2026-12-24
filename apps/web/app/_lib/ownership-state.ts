/** What handing over ownership answers when it doesn't happen: a code the screen turns into words in the person's language. */
export const OWNERSHIP_ERROR_CODES = ["invalid", "wrong", "limited", "unavailable", "reauth", "not_owner", "not_eligible", "not_available", "failed"] as const;
export type OwnershipErrorCode = (typeof OWNERSHIP_ERROR_CODES)[number];
export type OwnershipState = { code?: OwnershipErrorCode };
