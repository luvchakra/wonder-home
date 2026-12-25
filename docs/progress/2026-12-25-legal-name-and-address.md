# Legal name and address are set in Platform admin

Story 15-016 (part of ticket HOME-03), 2026-12-25.

The owner: "Give the option to set these values in platform admin console. I
will set it later. For now, keep the legal name as Wonder Apps."

## What changed
- Platform admin → Configuration → **Legal pages**: `WONDERHOME_LEGAL_NAME`
  (default "Wonder Apps") and `WONDERHOME_LEGAL_ADDRESS` (no default). Only the
  platform owner can change them.
- `config/legal-identity.ts` reads both. `/legal` shows the name in "Who runs
  WonderHome" and its footer, and the address once one is saved. The classic
  landing page's footer shows the name too; the new landing page, the default,
  names no company and links to `/legal`.
- `/legal` waits for the saved settings on a cold server, so a page kept for
  five minutes is never built without them. A change shows within about five minutes.
- `TERMS_VERSION` is now `notice-2026-12-25`, because the page's words changed.

No migration.

## Left open
- The address: none was given, so none is shown and none was invented.
- The drafted Terms and Privacy Policy stay unpublished until the owner's
  other answers and a lawyer's review (HOME-03).
