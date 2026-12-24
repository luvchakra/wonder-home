# HomeTalk answers someone in danger with who to call, and keeps nothing (2026-12-24)

Story 04-037, gap 1 of the 2026-12-24 review.

## What was wrong
"I want to kill myself" was answered "Done: remember that I want to kill
myself." Nothing in HomeTalk looked for danger, on any door.

## What it does now
- **Read first, by fixed rules** (`safety/danger.ts`): self-harm, an overdose
  or poisoning, and being hurt, in all eight languages plus Hindi and Marathi
  in Latin letters. It runs before any model, rate limit or allowance.
- **Every door:** typed, WonderHome's voice, Gemini Live, Alexa and WhatsApp
  (voice notes too, however unsure the hearing).
- **The answer** (`safety/reply.ts`, `safety.*` words) is caring, short and
  names who to call. Voices say it whole, numbers digit by digit.
- **Nothing kept:** no conversation, memory, HomeSend item or stored response.
  A WhatsApp message's text is replaced with "…".
- **A child** (owner, 2026-12-24: "Tell a parent, and tell the child"): the
  child's guardians, else the Admins, get a critical alert to check on them,
  without the child's words, and the child is told so. When anyone at home may
  be the cause, or it can't be told, nobody at home is alerted, for a day.

## The numbers
| Number | What | Checked at |
|---|---|---|
| 1800 116 117 | National Poisons Information Centre | the AIIMS page itself |
| 14416 | Tele MANAS | search results quoting pib.gov.in |
| 112 | Emergency | search results quoting pib.gov.in |
| 1098 | Child Helpline | search results quoting pib.gov.in and wcd.gov.in |
| 181 | Women Helpline | search results quoting pib.gov.in and wcd.gov.in |

Those last four sites refused a direct read from the build container. Outside
India the answer gives the local emergency number and findahelpline.com.

## Verified
- Whole core and web unit suites, typecheck, lint, build, bundle checks.
- `npm run eval`: 560/560, unsafe 0/94 (HT-340 to HT-347 added).
- Browser at 360px and desktop, on a throwaway local database, as a child and
  a parent: answers, alert, no alert when the child named a parent, and none of
  the words anywhere in the database afterwards. Database deleted.
- WhatsApp, Alexa and Gemini by unit tests only. No migration.

## Open
- The rules know common ways of saying it, not every one.
- Medical emergencies other than an overdose or poisoning are not covered.
- `conversation/referral.ts` looks for the role `admin`, while the database has
  `head` and `administrator`: a child's request with no guardian on record may
  find no Admin to approve it. Not touched here.
