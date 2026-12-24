#!/usr/bin/env bash
# Starts the nightly E2E suite's own Supabase on this machine (docs/CI.md):
# Postgres, Auth, PostgREST and Storage in Docker, every migration in
# supabase/migrations applied, nothing else in it. Prints the E2E_* and
# NEXT_PUBLIC_* variables the build and Playwright need, as NAME=value lines
# (appended to $GITHUB_ENV on a runner).
#
#   scripts/e2e-local-supabase.sh          start, print the variables
#   scripts/e2e-local-supabase.sh stop     stop it and delete its data
#
# Needs Docker. The CLI version is pinned so a new release can't change a night.
set -euo pipefail

CLI="npx -y supabase@2.122.1"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK="${RUNNER_TEMP:-/tmp}/wonderhome-e2e-supabase"

if [ "${1:-}" = "stop" ]; then
  [ -d "$WORK/supabase" ] && (cd "$WORK" && $CLI stop --no-backup >/dev/null 2>&1 || true)
  exit 0
fi

# The CLI reads <workdir>/supabase/{config.toml,migrations}.
rm -rf "$WORK"
mkdir -p "$WORK/supabase"
cp "$ROOT/e2e/local-supabase/config.toml" "$WORK/supabase/config.toml"
ln -s "$ROOT/supabase/migrations" "$WORK/supabase/migrations"

cd "$WORK"
# Only what the app uses: no Realtime, Studio, image proxy, edge functions,
# logging or pooler.
$CLI start -x realtime,studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta >&2

status=$($CLI status -o json 2>/dev/null)
value() { node -e 'const s=JSON.parse(require("fs").readFileSync(0,"utf8"));process.stdout.write(s[process.argv[1]]||"")' "$1" <<<"$status"; }
url=$(value API_URL)
publishable=$(value PUBLISHABLE_KEY)
[ -n "$publishable" ] || publishable=$(value ANON_KEY)
service=$(value SERVICE_ROLE_KEY)
if [ -z "$url" ] || [ -z "$service" ]; then
  echo "e2e-local-supabase: the CLI reported no API URL or service key" >&2
  exit 1
fi

out=$(cat <<VARS
NEXT_PUBLIC_SUPABASE_URL=$url
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$publishable
E2E_SUPABASE_URL=$url
E2E_SUPABASE_PUBLISHABLE_KEY=$publishable
E2E_SUPABASE_SERVICE_ROLE_KEY=$service
VARS
)
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "::add-mask::$service"
  echo "$out" >> "$GITHUB_ENV"
  echo "e2e-local-supabase: running at $url, $(ls "$ROOT/supabase/migrations"/*.sql | wc -l) migrations applied" >&2
else
  echo "$out"
fi
