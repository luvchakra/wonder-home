#!/usr/bin/env bash
# WonderHome on Google Cloud Run: one-time project setup (docs/hosting.md).
#
# Paste into Google Cloud Shell (https://shell.cloud.google.com) after setting
# PROJECT_ID below, or run:  PROJECT_ID=my-project bash setup.sh
# Safe to run again: every step checks what already exists and skips it.
#
# It creates, in one project, region asia-south1 (Mumbai):
#   1. the APIs it needs
#   2. Artifact Registry `wonderhome` (images; keeps the newest 10 of each)
#   3. service accounts: wonderhome-deployer (GitHub), wonderhome-run and
#      wonderhome-test-run (one per service, each reads only its own secrets)
#   4. Secret Manager secrets, EMPTY: you add the values in the console
#   5. the two Cloud Run services with Google's placeholder image, so their
#      permissions and the load balancer can be set before the first deploy
#   6. Workload Identity Federation: only github.com/luvchakra/wonder-home,
#      branches main and test, may act as wonderhome-deployer (no JSON keys)
#   7. one global HTTPS load balancer for both domains (about US$18/month),
#      with Google-managed certificates validated by DNS, so they are ready
#      before any traffic moves
# and prints the GitHub repository variables and the DNS records to add.
#
# It never reads, prints or stores a secret value.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-}"          # <- your project id, e.g. wonderhome-123456
REGION="asia-south1"
GITHUB_REPO="luvchakra/wonder-home"
GITHUB_REPO_ID="1371808507"           # numeric ids survive a rename
GITHUB_OWNER_ID="5313722"
PROD_HOST="home.wonderapps.biz"
TEST_HOST="test.home.wonderapps.biz"

if [ -z "$PROJECT_ID" ]; then
  echo "Set PROJECT_ID first:  PROJECT_ID=your-project-id bash setup.sh" >&2
  exit 1
fi

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
skip() { printf '   already there: %s\n' "$*"; }
made() { printf '   created: %s\n' "$*"; }

gcloud config set project "$PROJECT_ID" --quiet >/dev/null
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

if [ "$(gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)' 2>/dev/null)" != "True" ]; then
  echo "Billing is not linked to $PROJECT_ID. Link it first (Billing -> Link a billing account), then run this again." >&2
  exit 1
fi

# --------------------------------------------------------------------------
say "1. APIs"
gcloud services enable \
  run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  cloudresourcemanager.googleapis.com compute.googleapis.com \
  certificatemanager.googleapis.com --quiet
echo "   enabled"

# --------------------------------------------------------------------------
say "2. Artifact Registry"
if gcloud artifacts repositories describe wonderhome --location "$REGION" >/dev/null 2>&1; then
  skip "wonderhome"
else
  gcloud artifacts repositories create wonderhome --location "$REGION" \
    --repository-format docker --description "WonderHome web images" --quiet
  made "wonderhome"
fi
policy=$(mktemp)
cat > "$policy" <<'JSON'
[
  {"name": "keep-newest-10", "action": {"type": "Keep"}, "mostRecentVersions": {"keepCount": 10}},
  {"name": "keep-build-cache", "action": {"type": "Keep"}, "condition": {"tagState": "TAGGED", "tagPrefixes": ["cache"]}},
  {"name": "delete-older-than-30-days", "action": {"type": "Delete"}, "condition": {"olderThan": "2592000s"}}
]
JSON
gcloud artifacts repositories set-cleanup-policies wonderhome --location "$REGION" \
  --policy "$policy" --no-dry-run --quiet >/dev/null
echo "   cleanup policy: newest 10 kept, others deleted after 30 days"

# --------------------------------------------------------------------------
say "3. Service accounts"
sa() { echo "$1@$PROJECT_ID.iam.gserviceaccount.com"; }
for name in wonderhome-deployer wonderhome-run wonderhome-test-run; do
  if gcloud iam service-accounts describe "$(sa "$name")" >/dev/null 2>&1; then
    skip "$name"
  else
    gcloud iam service-accounts create "$name" --display-name "$name" --quiet
    made "$name"
  fi
done
DEPLOY_SA=$(sa wonderhome-deployer)

# --------------------------------------------------------------------------
say "4. Secrets (empty; add each value in the console)"
# secret name -> the runtime service account that may read it
declare -A SECRETS=(
  [prod-supabase-service-role-key]=wonderhome-run
  [prod-cron-secret]=wonderhome-run
  [prod-platform-admins]=wonderhome-run
  [test-supabase-service-role-key]=wonderhome-test-run
  [test-cron-secret]=wonderhome-test-run
  [test-platform-admins]=wonderhome-test-run
  [test-recipients]=wonderhome-test-run
)
for secret in "${!SECRETS[@]}"; do
  if gcloud secrets describe "$secret" >/dev/null 2>&1; then
    skip "$secret"
  else
    gcloud secrets create "$secret" --replication-policy automatic --quiet >/dev/null
    made "$secret"
  fi
  gcloud secrets add-iam-policy-binding "$secret" \
    --member "serviceAccount:$(sa "${SECRETS[$secret]}")" \
    --role roles/secretmanager.secretAccessor --quiet >/dev/null
done

# --------------------------------------------------------------------------
say "5. Cloud Run services (placeholder image until the first deploy)"
for service in wonderhome wonderhome-test; do
  if gcloud run services describe "$service" --region "$REGION" >/dev/null 2>&1; then
    skip "$service"
  else
    gcloud run deploy "$service" --region "$REGION" \
      --image us-docker.pkg.dev/cloudrun/container/hello \
      --service-account "$(sa "$service-run")" \
      --allow-unauthenticated --max-instances 1 --quiet >/dev/null
    made "$service"
  fi
  # The deployer may change only these two services ...
  gcloud run services add-iam-policy-binding "$service" --region "$REGION" \
    --member "serviceAccount:$DEPLOY_SA" --role roles/run.developer --quiet >/dev/null
  # ... and run them as their own runtime account.
  gcloud iam service-accounts add-iam-policy-binding "$(sa "$service-run")" \
    --member "serviceAccount:$DEPLOY_SA" --role roles/iam.serviceAccountUser --quiet >/dev/null
done
gcloud artifacts repositories add-iam-policy-binding wonderhome --location "$REGION" \
  --member "serviceAccount:$DEPLOY_SA" --role roles/artifactregistry.writer --quiet >/dev/null
echo "   wonderhome-deployer: run.developer on both services, artifactregistry.writer on wonderhome"

# --------------------------------------------------------------------------
say "6. Workload Identity Federation for GitHub Actions"
if gcloud iam workload-identity-pools describe github --location global >/dev/null 2>&1; then
  skip "pool github"
else
  gcloud iam workload-identity-pools create github --location global \
    --display-name "GitHub Actions" --quiet
  made "pool github"
fi
CONDITION="assertion.repository_id == '$GITHUB_REPO_ID' && assertion.repository_owner_id == '$GITHUB_OWNER_ID' && (assertion.ref == 'refs/heads/main' || assertion.ref == 'refs/heads/test')"
MAPPING="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository=assertion.repository,attribute.ref=assertion.ref"
if gcloud iam workload-identity-pools providers describe wonderhome --location global \
     --workload-identity-pool github >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc wonderhome --location global \
    --workload-identity-pool github --attribute-mapping "$MAPPING" \
    --attribute-condition "$CONDITION" --quiet >/dev/null
  skip "provider wonderhome (condition refreshed)"
else
  gcloud iam workload-identity-pools providers create-oidc wonderhome --location global \
    --workload-identity-pool github --display-name "$GITHUB_REPO" \
    --issuer-uri https://token.actions.githubusercontent.com \
    --attribute-mapping "$MAPPING" --attribute-condition "$CONDITION" --quiet
  made "provider wonderhome"
fi
POOL="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
  --member "principalSet://iam.googleapis.com/$POOL/attribute.repository_id/$GITHUB_REPO_ID" \
  --role roles/iam.workloadIdentityUser --quiet >/dev/null
echo "   only $GITHUB_REPO (main, test) may act as wonderhome-deployer"

# --------------------------------------------------------------------------
say "7. HTTPS load balancer for $PROD_HOST and $TEST_HOST"
# Cloud Run domain mapping is not offered in asia-south1, and Firebase Hosting
# forwards only a cookie named __session (Supabase sign-in uses its own), so
# both domains go through one global load balancer: one IP, one certificate
# per domain, the host name picks the service.
if gcloud compute addresses describe wonderhome-ip --global >/dev/null 2>&1; then
  skip "address wonderhome-ip"
else
  gcloud compute addresses create wonderhome-ip --global --ip-version IPV4 --quiet
  made "address wonderhome-ip"
fi
LB_IP=$(gcloud compute addresses describe wonderhome-ip --global --format='value(address)')

for service in wonderhome wonderhome-test; do
  if gcloud compute network-endpoint-groups describe "$service-neg" --region "$REGION" >/dev/null 2>&1; then
    skip "$service-neg"
  else
    gcloud compute network-endpoint-groups create "$service-neg" --region "$REGION" \
      --network-endpoint-type serverless --cloud-run-service "$service" --quiet
    made "$service-neg"
  fi
  if gcloud compute backend-services describe "$service-backend" --global >/dev/null 2>&1; then
    skip "$service-backend"
  else
    gcloud compute backend-services create "$service-backend" --global \
      --load-balancing-scheme EXTERNAL_MANAGED --quiet
    made "$service-backend"
  fi
  if ! gcloud compute backend-services describe "$service-backend" --global \
       --format='value(backends[].group)' | grep -q "$service-neg"; then
    gcloud compute backend-services add-backend "$service-backend" --global \
      --network-endpoint-group "$service-neg" --network-endpoint-group-region "$REGION" --quiet
  fi
done

if gcloud compute url-maps describe wonderhome-lb --global >/dev/null 2>&1; then
  skip "url map wonderhome-lb"
else
  gcloud compute url-maps create wonderhome-lb --global --default-service wonderhome-backend --quiet
  made "url map wonderhome-lb"
fi
if ! gcloud compute url-maps describe wonderhome-lb --global --format='value(hostRules[].hosts)' | grep -q "$TEST_HOST"; then
  gcloud compute url-maps add-path-matcher wonderhome-lb --global --path-matcher-name test \
    --default-service wonderhome-test-backend --new-hosts "$TEST_HOST" --quiet
fi

# Certificates validated by a DNS record, so they become active before the
# domains point here (no downtime at cutover).
for pair in "prod:$PROD_HOST" "test:$TEST_HOST"; do
  key=${pair%%:*}; host=${pair#*:}
  if gcloud certificate-manager dns-authorizations describe "wonderhome-$key-auth" >/dev/null 2>&1; then
    skip "dns authorization for $host"
  else
    gcloud certificate-manager dns-authorizations create "wonderhome-$key-auth" --domain "$host" --quiet
    made "dns authorization for $host"
  fi
  if gcloud certificate-manager certificates describe "wonderhome-$key-cert" >/dev/null 2>&1; then
    skip "certificate for $host"
  else
    gcloud certificate-manager certificates create "wonderhome-$key-cert" --domains "$host" \
      --dns-authorizations "wonderhome-$key-auth" --quiet
    made "certificate for $host"
  fi
done
if gcloud certificate-manager maps describe wonderhome-certs >/dev/null 2>&1; then
  skip "certificate map"
else
  gcloud certificate-manager maps create wonderhome-certs --quiet
  made "certificate map"
fi
for pair in "prod:$PROD_HOST" "test:$TEST_HOST"; do
  key=${pair%%:*}; host=${pair#*:}
  if gcloud certificate-manager maps entries describe "wonderhome-$key" --map wonderhome-certs >/dev/null 2>&1; then
    skip "map entry $host"
  else
    gcloud certificate-manager maps entries create "wonderhome-$key" --map wonderhome-certs \
      --hostname "$host" --certificates "wonderhome-$key-cert" --quiet
    made "map entry $host"
  fi
done

if gcloud compute target-https-proxies describe wonderhome-https --global >/dev/null 2>&1; then
  skip "https proxy"
else
  gcloud compute target-https-proxies create wonderhome-https --global \
    --url-map wonderhome-lb --certificate-map wonderhome-certs --quiet
  made "https proxy"
fi
if gcloud compute forwarding-rules describe wonderhome-https --global >/dev/null 2>&1; then
  skip "forwarding rule :443"
else
  gcloud compute forwarding-rules create wonderhome-https --global \
    --load-balancing-scheme EXTERNAL_MANAGED --address wonderhome-ip \
    --target-https-proxy wonderhome-https --ports 443 --quiet
  made "forwarding rule :443"
fi

# Plain http:// redirects to https:// (shares the same IP; no extra charge
# below five forwarding rules).
if gcloud compute url-maps describe wonderhome-http --global >/dev/null 2>&1; then
  skip "http redirect"
else
  redirect=$(mktemp)
  printf 'name: wonderhome-http\ndefaultUrlRedirect:\n  httpsRedirect: true\n  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT\n' > "$redirect"
  gcloud compute url-maps import wonderhome-http --global --source "$redirect" --quiet
  gcloud compute target-http-proxies create wonderhome-http --global --url-map wonderhome-http --quiet
  gcloud compute forwarding-rules create wonderhome-http --global \
    --load-balancing-scheme EXTERNAL_MANAGED --address wonderhome-ip \
    --target-http-proxy wonderhome-http --ports 80 --quiet
  made "http redirect"
fi

# --------------------------------------------------------------------------
say "Done. Send these to Claude (none of them is a secret)"
cat <<EOF

GitHub repository variables (Settings -> Secrets and variables -> Actions -> Variables):
  GCP_PROJECT_ID   = $PROJECT_ID
  GCP_REGION       = $REGION
  GCP_WIF_PROVIDER = $POOL/providers/wonderhome
  GCP_DEPLOY_SA    = $DEPLOY_SA

Load balancer IP (the A records point here only at cutover):
  $LB_IP

DNS records to add now (they only prove the domains for the certificates;
no traffic moves):
EOF
for key in prod test; do
  gcloud certificate-manager dns-authorizations describe "wonderhome-$key-auth" \
    --format='value(dnsResourceRecord.type, dnsResourceRecord.name, dnsResourceRecord.data)' \
    | awk '{ printf "  %s  %s  ->  %s\n", $1, $2, $3 }'
done
cat <<EOF

Cloud Run service URLs (for checks before the domains move):
  $(gcloud run services describe wonderhome --region "$REGION" --format='value(status.url)')
  $(gcloud run services describe wonderhome-test --region "$REGION" --format='value(status.url)')

Next: add a value to each secret in Secret Manager (see the click list).
EOF
