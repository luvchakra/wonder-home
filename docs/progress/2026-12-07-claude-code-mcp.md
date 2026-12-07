# Claude Code: Supabase MCP and Vercel CLI by token

**What.** Added `.mcp.json` with two Supabase MCP servers, `supabase-prod`
(`wonderhome`) and `supabase-test` (`wonderhome-test`), each pinned with
`--project-ref` and authenticated by `${SUPABASE_ACCESS_TOKEN}` from the
environment. Documented Vercel access through the CLI with `VERCEL_TOKEN`,
`VERCEL_ORG_ID` and `VERCEL_PROJECT_ID`. Setup and the variable list:
`docs/claude-code-mcp.md`.

**Why.** The owner's claude.ai Supabase and Vercel connectors are signed in to
the WonderWorks accounts; WonderHome lives in different ones and one login
can't hold both (owner, 2026-12-07). Tokens go only in the Claude Code
environment's variables, never in the repo.

**Verified.** `@supabase/mcp-server-supabase@0.21.0` accepts `--project-ref`
and `--read-only` and reads `SUPABASE_ACCESS_TOKEN` (checked in the package);
without the token it refuses to start, with one it starts. Vercel's hosted MCP
takes OAuth only (vercel.com/docs/agent-resources/vercel-mcp), so it isn't in
`.mcp.json`. The Vercel CLI flags in the doc were checked against
`vercel@latest --help`. Not yet run against the real projects: that needs the
owner's tokens.

**Open.** The owner sets the variables and runs `/mcp` in a new session.
Production is read-write because the migration rule uses `apply_migration`;
add `--read-only` to `supabase-prod` if that changes.
