# Emails load nothing from the web

**Date:** 2026-12-25 · **Kind:** fix, every outgoing email

## Why
The owner asked that no app's email makes Gmail ask "show images?". WonderHome's fetched a logo, a 164 KB banner and two typefaces from the web, and carried a hidden preview line padded with invisible characters, which spam filters dislike.

## Done
- The mark and the house banner the owner approved travel inside the message as inline parts (about 50 KB together, shrunk by `scripts/email-art.mjs` into `email/art.ts`). The mailer attaches only those the email shows (`email/inline-art.ts`).
- No web fonts: the reader's own typefaces, as Gmail already showed.
- No hidden preview line: the inbox preview is the email's first words.
- `email/self-contained.test.ts` builds every email and fails on anything fetched or hidden, and on a new email writer it doesn't cover.
- `public/email/hello-home.png` stays: emails already sent point at it.

## Verified
Unit tests, typecheck, and the emails drawn in a browser with the network blocked at 360 and 640 px.

## Needs a person
How Gmail shows it can only be seen in a real inbox.
