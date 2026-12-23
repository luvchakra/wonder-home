# 2026-12-23 — Weekly code scan, shorter report storage

**What and why.** The CodeQL job ran on every pull request and push, about 3 of the 5 billed minutes of each Supply chain run. It is replaced by a weekly Semgrep scan (JavaScript, TypeScript, React, security-audit, Node and JWT rules) that fails on an error-level finding. Nightly test reports are kept 3 days instead of 14, and the dependency reports 7 instead of 90.

**Verified.** The same rule sets run locally on this commit: no error-level finding. Two warnings, both read and safe: the careers page's structured data escapes every "<", and the notification email escapes its text (`packages/core/src/notifications/email.ts`).

**Less covered.** Semgrep's open rules do not follow data across files the way CodeQL does.

**Open.** The five-minute delivery clock still runs on GitHub (about 18,000 minutes a month). Moving it back to Vercel waits for a paid Vercel plan.

**Where.** `.github/workflows/supply-chain.yml`, `e2e-nightly.yml`, `docs/CI.md`, `docs/security/supply-chain.md`.
