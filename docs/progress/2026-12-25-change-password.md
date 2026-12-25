# Change password while signed in, on proof of the current one (HUB-18, HOME-41)

**Date:** 2026-12-25 · **Kind:** feature, security fix

## Why
A signed-in person could not change their password: Settings had no option, and "Forgot password?" sends anyone signed in back to Home. But `/reset-password` changed it for anyone signed in who typed the address, without asking for the current one, so someone holding an unlocked phone could take the account. The owner said yes to fixing both.

## Done
- **Profile → Change password** (`/settings/password`): the current password once, the new one twice. Other devices are signed out. Five tries in 15 minutes per account (`auth.password_change`). An account that signs in only with Google or a phone is told there is nothing to change.
- **`/reset-password`** works only in a session an emailed link (or texted code) opened in the last 30 minutes, read from the verified token's `amr` (`security/password-change.ts`). Anyone else signed in is sent to Change password. Setting the new password ends every session, signs in again and so uses the link up.
- **Set up your household** has a Log out button; there was no menu to reach one from.
- Help ("Signing in and passwords") and settings search, in all eight languages.

## Supabase's own check
Supabase can refuse any password change that comes without the current one ("Require current password when updating", `security_update_password_require_current_password`), which also stops someone calling it directly with a copied session. It does not recognise a link WonderHome emailed itself as a reset, so the reset action sets the password with the server's key once it has checked the link. Turned on for live after this is deployed; tested locally with it off and on.

## Verified
`e2e/change-password.spec.ts` (new) and `e2e/sign-out.spec.ts` at phone and computer sizes against a local Supabase and a production build. Checked at 360 px.
