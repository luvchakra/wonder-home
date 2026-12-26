#!/usr/bin/env bash
# The automatic tests of a release (docs/releases.md). They run only when the owner has switched them on.
#
#   scripts/release-tests.sh suites   unit tests, then the browser suite on a fresh build with its own database
#   scripts/release-tests.sh site     waits for the test site to have RELEASE_SHA, then checks it
#
# Everything runs even after a failure, and leaves its report in test-results/; the exit code says if any failed.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p test-results
out="$PWD/test-results"
failed=0

case "${1:-}" in
  suites)
    (cd packages/core && npx vitest run --reporter=default --reporter=junit --outputFile.junit="$out/unit-core.xml") || failed=1
    (cd apps/web && npx vitest run --reporter=default --reporter=junit --outputFile.junit="$out/unit-web.xml") || failed=1
    # Its database's address stays inside this subshell, so nothing later can mistake it for the test site's.
    (
      set -e
      trap 'scripts/e2e-local-supabase.sh stop' EXIT
      vars=$(GITHUB_ENV="" scripts/e2e-local-supabase.sh)
      set -a; eval "$vars"; set +a
      export E2E_SERVER_SERVICE_KEY=1 E2E_SKIP_BUILD=1 PLAYWRIGHT_JSON_OUTPUT_FILE="$out/browser.json"
      npm run build
      timeout 30m npx playwright test --trace=off --output="${RUNNER_TEMP:-/tmp}/e2e" --reporter=list,json
    ) || failed=1
    ;;
  site)
    version=$(node scripts/release-test-site.mjs await) || exit 1
    RELEASE_BASE_URL=https://test.home.wonderapps.biz RELEASE_VERSION="$version" RELEASE_REPORT="$out/test-site.json" \
      npx playwright test -c playwright.release.config.ts || failed=1
    ;;
  *)
    echo "Say suites or site." >&2
    exit 2
    ;;
esac
exit $failed
