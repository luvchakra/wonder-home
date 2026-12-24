# Sign-up and password-reset emails

Supabase Auth sends these, not WonderHome's own mailer (`packages/core/src/email/mailer.ts`). Its settings are per Supabase project and separate from Platform admin → Email.

- **Mail server:** Supabase dashboard → Authentication → Emails → SMTP. Use the same mailbox as Platform admin → Email. If that mailbox's password changes, change it in both places. Without custom SMTP, Supabase sends only to its own project team, two emails an hour.
- **Site address:** Authentication → URL Configuration. Live is `https://home.wonderapps.biz`, with `https://home.wonderapps.biz/auth/callback**` allowed.
- **Wording and hourly limit:** `supabase/email-templates/`, applied with `scripts/auth-email-templates.sh <project-ref>`.
- **Links:** they carry a `token_hash`, which `/auth/callback` verifies in any browser. Supabase's default link carries a code that works only in the browser that asked for it, and a phone's mail app often opens another.
