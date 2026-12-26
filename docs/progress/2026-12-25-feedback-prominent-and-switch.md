# Send feedback is easy to notice, and can be turned off (16-015)

Owner, 2026-12-25: "make the feedback option prominent so users can give their feedback. make disable possible in platform admin".

## What changed

- **Phone:** a Send feedback card on Home (adults and children), and a row pinned under the More menu, in sight however far the list is scrolled. The account menu, More page and Get help keep theirs.
- **Computer:** Send feedback in the side menu, above Settings, on every screen. It left the account menu there, which opens right beside it (rule 14).
- **The switch:** Platform admin → Feedback → "Let people send feedback". On by default; owners and operators change it (`settings.manage`), support staff see it. It is the `platform_settings` key `feedback.enabled`, written through the audited `platform_setting_set`, so there is no migration.
- **Off:** every way in disappears, and so do the Get help section and FAQ, in the guide's search too. `/feedback` opened by its address says feedback isn't being taken and still lists what the person sent, which they can remove. `sendFeedbackAction` and `editFeedbackAction` refuse. Staff still read and answer.

## Verified

- Unit tests for the setting, both feedback actions and the staff switch; typecheck, lints, bundle check and a production build.
- In a browser against a local database, 360 and 1280 px, as an Admin and as a child, on and off: links shown or gone, no sideways overflow, a page left open while the switch was turned off was refused, received feedback still readable, and turning it on again brought it back.

## Limits

- Other servers keep the setting for up to 30 seconds, so a change reaches everyone within a minute.
- The refusal is in the app's server, not in the database: a member calling the database API directly with their own session could still add a row, within the twenty a day.

## Where

`packages/core/src/platform/settings.ts`, `components/shell/{primary-nav,nav-drawer-panel,viewer-menu-content}.tsx`, `apps/web/app/_components/feedback-card.tsx`, `apps/web/app/feedback/`, `apps/web/app/platform-admin/feedback/`.
