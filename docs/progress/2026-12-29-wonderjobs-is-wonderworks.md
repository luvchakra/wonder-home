# WonderJobs is now called WonderWorks

**Asked (owner, 2026-12-29):** "change wonder jobs to wonder works everywhere", and list what can't be changed.

## What was done
- Every text a person reads: the careers pages' footer and withdraw message, the "busy" and "can't reach" messages, and Platform admin (Careers connection, Integrations, the "WonderWorks address" setting).
- **The address, which was a fault on live:** the code still called `jobs.wonderapps.biz`, which no longer exists (404, `DEPLOYMENT_NOT_FOUND`), and no other address was saved. It now calls `works.wonderapps.biz`, where the same API answers.
- Code: `careers/wonderworks.ts`, `createWonderWorksClient`, and the settings `WONDERWORKS_CAREERS_URL` and `WONDERWORKS_CAREERS_KEY`. The old setting names were saved nowhere (live and test databases and Vercel checked), so nothing needs moving.
- Comments, tests, docs, backlog and tracker.

## What keeps the old name, and why
- `supabase/migrations/20261021080000_careers_key.sql`: it has already run. The two table descriptions, one function and the Vault entry's description it made on live say it too; no person or screen reads them.
- `.gitleaksignore`: names a file as it was in an old commit.
- `luvchakra/wonder-jobs`: the repository's real name.
- `jobs.wonderapps.biz` in older progress notes: the address at that time.
- The key prefixes `wjcs_` and `wjst_`: WonderWorks makes and checks them.

## Open
- After the release, Platform admin → Careers connection → Test connection shows whether WonderWorks still accepts the key saved on 2026-10-21.
