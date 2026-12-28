#!/usr/bin/env bash
#
# Vercel ignore command. Exit 0 to SKIP the build, exit 1 to BUILD.
#
# A merge that changes nothing on the site is not built, gets no release and no
# live check, and goes out with the next one that does (docs/releases.md). The
# rule is scripts/site-changed.mjs, shared with the other apps: it compares with
# the version Vercel built last, and any doubt builds. It does NOT save a slot of
# the plan's daily deployment allowance: Vercel counts the deployment once it
# creates it, before this script runs. Branch deployments are kept off in
# vercel.json's `git.deploymentEnabled`.

set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

# Only main (production) and test (the test environment, a Preview deployment
# of the same project; docs/test-environment.md) ever build. The owner stays on
# Vercel for now (2026-12-05); Cloud Run is ready but off (docs/hosting.md).
# vercel.json's `git.deploymentEnabled` already keeps every other branch from
# deploying; this is the second lock, in case a deployment is created anyway.
ref="${VERCEL_GIT_COMMIT_REF:-}"
if [ -n "$ref" ] && [ "$ref" != "main" ] && [ "$ref" != "test" ]; then
  echo "Skipping build: branch $ref is neither main nor test"
  exit 0
fi

# The test site is only pushed to when somebody waits for that exact version there.
if [ "$ref" = "test" ]; then
  echo "Building: the test site was asked for this version"
  exit 1
fi

# WonderHome's own folders that no page, build step or seed reads; site-changed.mjs has the shared list.
# Any ending but a clean "skip" builds.
node scripts/site-changed.mjs \
  backlogs/ tracking/ design/ security/ architecture/ database/ \
  e2e-release/ playwright.release.config.ts || exit 1
exit 0
