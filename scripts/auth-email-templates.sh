#!/usr/bin/env bash
# Puts supabase/email-templates/ and the hourly email limit on a Supabase project's sign-in settings.
# Run it only once the code that reads `token_hash` in /auth/callback is deployed there,
# and custom SMTP is on (docs/auth-email.md). Usage:
#   SUPABASE_ACCESS_TOKEN=… scripts/auth-email-templates.sh <project-ref>
# (No token needed where the network adds it.)
set -euo pipefail
ref="${1:?project ref}"
dir="$(cd "$(dirname "$0")/.." && pwd)/supabase/email-templates"
url="https://api.supabase.com/v1/projects/$ref/config/auth"
auth=()
[ -n "${SUPABASE_ACCESS_TOKEN:-}" ] && auth=(-H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN")

if [ "$(curl -fsS "${auth[@]}" "$url" | jq -r '.smtp_host // ""')" = "" ]; then
  echo "Custom SMTP is not set on $ref: turn it on first (docs/auth-email.md)." >&2
  exit 1
fi

jq -n --rawfile confirmation "$dir/confirmation.html" --rawfile recovery "$dir/recovery.html" '{
  mailer_subjects_confirmation: "Confirm your email address for WonderHome",
  mailer_templates_confirmation_content: $confirmation,
  mailer_subjects_recovery: "Set a new WonderHome password",
  mailer_templates_recovery_content: $recovery,
  rate_limit_email_sent: 30
}' | curl -fsS "${auth[@]}" -X PATCH "$url" -H 'content-type: application/json' -d @- \
  | jq '{site_url, smtp_host, rate_limit_email_sent, mailer_subjects_confirmation, mailer_subjects_recovery}'
