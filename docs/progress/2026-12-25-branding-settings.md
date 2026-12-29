# Branding: the name, logo and colours in one place (16-018)

Owner, 2026-12-25: change the app's name, logo and colours in Platform admin, and have every screen and email follow.

## What was done
- **Platform admin → Branding** (`apps/web/app/platform-admin/branding/`): name, name under the icon, tagline, description, logo, and the main, second, background and text colours, with a preview and "Go back to the original branding". It links to the one editor of the email sender, contact address and legal name.
- **The name.** Code, catalogs, prompts and stored rows keep saying "WonderHome". It becomes the saved name where words reach a person: the JSX runtime (`@wonderhome/core/branded`), `i18n/translate.ts`, the mailer, push, WhatsApp, Alexa, live voice, speech, API errors and exports, all through `rebrand()` (`brand/identity.ts`). Typed and spoken words go the other way (`unbrand()`), so HomeTalk understands the new name. With nothing saved, nothing changes.
- **The logo.** Icons, the maskable icon, the share card and the email logo are drawn once, on saving, and kept in `platform_brand_files` (service role only), served from `/brand/<set>/<file>`. Each save makes a new set, so no cache shows an old one.
- **The colours** (`brand/palette.ts`) derive the tokens from the four picked ones. The main colour is darkened until white words on it read at 4.5:1; a background or text colour that would be hard to read is refused. Success, warning, danger and area colours stay.
- A name over 14 characters takes two lines in the header, whole.

## What cannot follow
WhatsApp's sender name, picture and approved template; Google's consent screen; the Alexa skill's name; Razorpay's business name; the web and mailbox addresses; icons already installed on a phone; emails already sent. HomeTalk, HomeSend and HomeBrain are feature names and stay. The email illustrations, invitation artwork and the font are not settings. The name WonderWorks sees this app by (`CAREERS_APP_NAME`) and the developer API description are identifiers.

## Verified
Core and web unit tests, typecheck, lint, security suite, bundle budgets and migration lint; database tests for the new table and platform settings. On a local database with a production build, another name, logo and colours were saved and 43 pages crawled at 360 px: no "WonderHome" left, no overflow, no console error; then set back to the original. No real email was sent under another name.

## Open
Migration `20261225200000_platform_brand_files.sql` goes to test, then live. The live brand itself was not changed.
