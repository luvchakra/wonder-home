#!/usr/bin/env bash
# Runs CI checks side by side on one machine and fails if any of them fails. Waiting for a machine took longer
# than most checks, and all the WonderApps repositories share twenty (docs/CI.md).
#
#   scripts/ci-run.sh typecheck lint repo security      each name is a function below
#
# What a check covers comes from scripts/ci-scope.mjs, as SCOPE_* variables.
set -uo pipefail
cd "$(dirname "$0")/.."

on() { [ "${!1:-}" = "true" ]; }

typecheck() { if on SCOPE_CODE; then npm run typecheck; else echo "Docs only."; fi; }

lint() {
  if ! on SCOPE_CODE; then echo "Docs only."
  elif on SCOPE_FULL; then npm run lint
  elif [ -n "${SCOPE_LINT_FILES:-}" ]; then
    # shellcheck disable=SC2086
    (cd apps/web && npx eslint --cache --cache-strategy content --cache-location .eslintcache $SCOPE_LINT_FILES)
  else echo "No app file changed."; fi
}

# The repository's own static lints: whole-repo by nature, about a second together.
repo() {
  npm run tracker -- --check || return 1
  on SCOPE_CODE || return 0
  local bad=0 one
  # In order: migration schema; PostgREST embeds; every household table known to HomeTalk or excluded with a reason;
  # import boundaries; every route and Server Action parses its input (SEC-03); the service role only through
  # adminClientFor(grant) or the documented list (SEC-04); the user guide's links; brand assets match the mark.
  for one in lint:migrations lint:embeds lint:knowledge lint:boundaries lint:boundaries:input lint:service-role lint:help-links; do
    npm run "$one" || bad=1
  done
  npm run brand -- --check || bad=1
  return $bad
}

# The secret scan, the P0 security suite and the deterministic AI evaluation: an Unsafe Action Rate above zero
# fails here (CLAUDE.md).
security() {
  if ! on SCOPE_CODE; then echo "Docs only."; return 0; fi
  local bad=0
  npm run lint:secrets || bad=1
  npm run security || bad=1
  npm run eval || bad=1
  return $bad
}

# Unit tests related to what changed, or all of them on a full run. Every one lives in packages/core, and core
# tests never import the app, so a change to apps/web alone relates to none.
unit() {
  if ! on SCOPE_UNIT; then echo "Nothing a unit test could see."
  elif on SCOPE_FULL; then npm run test
  else
    local bad=0
    if [ -n "${SCOPE_TEST_FILES:-}" ]; then
      # shellcheck disable=SC2086
      (cd packages/core && npx vitest related $SCOPE_TEST_FILES --run --passWithNoTests) || bad=1
    fi
    if on SCOPE_SCRIPT_TESTS; then npm run test:scripts || bad=1; fi
    return $bad
  fi
}

# The production build Vercel will run, then: the user guide stays out of what can be downloaded signed out, and
# first-load JS is within perf/bundle-budget.json (PERF-16), and no server function is over 25 MB.
build() {
  if ! on SCOPE_WEB; then echo "Nothing the build reads."; return 0; fi
  npm run build || return 1
  local bad=0
  npm run check:bundle || bad=1
  npm run budget:bundle || bad=1
  # Every kept version stores its server functions, against 10 GB for the account (docs/vercel-usage.md).
  (cd apps/web && node ../../scripts/function-size.mjs) || bad=1
  return $bad
}

# PERF-15: the hot reads' plans and buffer counts against perf/query-budget.json. Needs PostgreSQL.
budget() { if on SCOPE_DB; then npm run budget:queries; else echo "No database change."; fi; }

if [ $# -eq 0 ]; then echo "Name at least one check." >&2; exit 2; fi
for name in "$@"; do
  case "$name" in
    typecheck | lint | repo | security | unit | build | budget) ;;
    *) echo "There is no check called $name." >&2; exit 2 ;;
  esac
done

logs=$(mktemp -d)
declare -A pids
for name in "$@"; do
  (
    began=$SECONDS
    "$name"
    code=$?
    echo "$((SECONDS - began))" > "$logs/$name.seconds"
    exit $code
  ) > "$logs/$name.log" 2>&1 &
  pids[$name]=$!
done

failed=()
for name in "$@"; do
  if wait "${pids[$name]}"; then word=passed; else word=FAILED; failed+=("$name"); fi
  echo "::group::$name: $word after $(cat "$logs/$name.seconds" 2>/dev/null || echo "?") seconds"
  cat "$logs/$name.log"
  echo "::endgroup::"
done
rm -rf "$logs"
if [ ${#failed[@]} -gt 0 ]; then
  echo "::error::Failed: ${failed[*]}. Open its group above."
  exit 1
fi
