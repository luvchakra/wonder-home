# The school portal is hidden, and saved website passwords are encrypted (HOME-18, HOME-32)

## Hidden (HOME-18)
Signing in to a school's website has only ever read practice sites (`practicetestautomation.com`, `saucedemo.com`), never a real school, and no fetch has run since 2026-11-20.

- One switch, **Platform admin → Integrations → School portals → "Connect a school's website"** (`WONDERHOME_SCHOOL_PORTAL`), off by default; read by `connectors/offered.ts`. On brings everything back, with no deploy.
- Off hides: the website half of Connect school on Connections, the "Browser automation" connection type and any saved connection of that type, and both "Connect school" buttons and the portal's health line on Kids & School. The server refuses to create or test one. Connect school keeps "Forward to WonderHome", which works for any school.
- Nothing was deleted: code, tables, saved connections and the worker stay.
- The guide's school section no longer describes portals, in all eight languages. Turning the switch on for families means restoring those sentences (git history of `help.guide.school.body.12`).

## Encrypted (HOME-32)
- `security/sealed-secret.ts`: AES-256-GCM, key in the Vercel variable `CONNECTION_SECRETS_KEY` (32 random bytes, base64url), never in the database or Platform admin. The row a value belongs to is bound in, so a sealed value can't be opened from another row.
- Covers `school_portal_credentials.password`, every secret in `connection_secrets` (REST auth values too) and the browser session in `portal_sessions`.
- With no key, saving is refused before anything is written; nothing is ever saved in the clear.
- Values saved earlier still open. **Platform admin → Secrets → "Encrypt them now"** (owner only, audited with counts only) replaces each, after checking the encrypted one opens to the same value.
- If the key is ever lost or changed, the saved passwords can't be opened and must be typed again.
- The portal worker needs the same key before it is used again (`apps/portal-worker/README.md`).

Fixed on the way: changing a saved connection's password always failed ("permission denied"), because an upsert reads the secret column back. It now updates, then inserts if there was none (`scripts/test-connections-rls.mjs`).

## Verified
Unit tests for sealing, saving, reading and the re-save; database tests for both tables; the gates run in the PR.

## Open
- Passwords saved before this stay readable in the database until the owner presses the button.
- Whether to finish the school portal is the owner's decision.
