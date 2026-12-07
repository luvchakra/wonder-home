# Claude Code: Supabase and Vercel access for this repo

WonderHome's Supabase and Vercel accounts are not the ones the owner's claude.ai
connectors are signed in to (those point at WonderWorks), and one claude.ai
login can't hold both. So this repo carries its own token-based setup
(owner, 2026-12-07). No secret is ever in the repo, a PR or a chat: tokens live
only in the Claude Code cloud environment's variables (or your local shell).

## Supabase: `.mcp.json`

`.mcp.json` starts the official Supabase MCP server
(`@supabase/mcp-server-supabase`, pinned to 0.21.0) twice, each locked to one
project with `--project-ref`:

| Server | Project | Ref (default) | Tools show as |
| --- | --- | --- | --- |
| `supabase-prod` | `wonderhome` (live) | `kqxndableyysxqhxiorz` | `mcp__supabase-prod__*` |
| `supabase-test` | `wonderhome-test` | `nqadkrxwzivnpqtolloq` | `mcp__supabase-test__*` |

With `--project-ref` the server exposes only that project's tools (no
`list_projects`, `create_project` or other account-level tools), so a session
can't wander into another project by mistake. Both are read-write: CLAUDE.md
("Applying a migration to the live project") applies production migrations
with `apply_migration`. To make production read-only, add `"--read-only"` to
the `supabase-prod` args; migrations then go through the SQL Editor by hand.

Refs aren't secrets and default to the values above; `SUPABASE_PROD_REF` /
`SUPABASE_TEST_REF` override them if a project is ever replaced.

Use `supabase-test` for anything exploratory, QA data and first applies; touch
`supabase-prod` only for the production step of a migration, advisors and
read-only checks. If a session also shows `mcp__Supabase__*` tools, those come
from the claude.ai connector and reach the WonderWorks account, not WonderHome.

## Vercel: the CLI with a token

Vercel's MCP (`https://mcp.vercel.com`) accepts only OAuth sign-in, not an
access token (checked 2026-12-07, vercel.com/docs/agent-resources/vercel-mcp),
so a cloud session can't use it for a second account. Use the Vercel CLI,
which reads `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` (no
`vercel link` needed):

```bash
V="npx -y vercel@latest --token $VERCEL_TOKEN"
$V ls -e production                       # production deployments
$V ls -e preview --status READY           # test deployments (Preview)
$V inspect <deployment-url> --logs        # build log
$V logs -e production --since 1h          # runtime logs, production
$V logs -e preview --since 1h             # runtime logs, test
$V env ls -e production                   # names only; never print values
$V env ls -e preview --git-branch test    # test's branch-scoped variables
```

Prod and test are the same Vercel project (`docs/test-environment.md`):
production is the Production environment from `main`; test is the Preview
environment on branch `test`. Mind the build-slot budget (CLAUDE.md): never
deploy from the CLI to work around it.

## Variables to set

Claude Code on the web → the environment this repo's sessions use → Environment
variables (or `export` them locally):

| Variable | Value | Where to get it |
| --- | --- | --- |
| `SUPABASE_ACCESS_TOKEN` | a personal access token of the Supabase account that owns `wonderhome` and `wonderhome-test` | supabase.com/dashboard/account/tokens |
| `VERCEL_TOKEN` | an access token scoped to team WonderHomeTeam | vercel.com/account/settings/tokens |
| `VERCEL_ORG_ID` | `team_t1QQKW2ZVb3jt7R1FcSkyelC` | not secret |
| `VERCEL_PROJECT_ID` | `prj_kQ8Yy1VUSvw8NncR9O0zMW72wHkz` | not secret |
| `SUPABASE_PROD_REF`, `SUPABASE_TEST_REF` | optional | only if a project changes |

A Supabase personal access token reaches every project on the account,
production included; `--project-ref` limits what the MCP server does with it,
not what the token could do. Give it an expiry and revoke it from the same page
if it leaks. CI still doesn't use one for the test database
(`docs/test-environment.md`). The environment's network policy must allow
`registry.npmjs.org`, `api.supabase.com` and `api.vercel.com`.

## Checking it works

Start a new session on this repo and run `/mcp`: `supabase-prod` and
`supabase-test` should be connected (approve them if asked: they come from the
project's `.mcp.json`). Ask for `list_tables` on `supabase-test`; it should
list the `wh` schema. For Vercel, `npx vercel@latest ls --token "$VERCEL_TOKEN"`
should list `wonder-home` deployments.
