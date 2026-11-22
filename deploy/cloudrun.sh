#!/usr/bin/env bash
# Deploys GharSaathi (website + API + Gemini Live bridge) to Cloud Run as its own service.
#
# Prerequisites (once):
#   gcloud auth login && gcloud config set project <PROJECT_ID>
#   gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com
#   Secrets gharsaathi-gemini-key and gharsaathi-coordinator-key, readable by the runtime service account.
#
# Usage: deploy/cloudrun.sh
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null)}"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-gharsaathi}"
MODEL="${GEMINI_LIVE_MODEL:-gemini-3.8-live}"

if [[ -z "${PROJECT_ID}" ]]; then
  echo "Set PROJECT_ID or run: gcloud config set project <PROJECT_ID>" >&2
  exit 1
fi

# The SQLite ledger and the call limits live in one instance's memory and disk, so run at most one.
# Live calls are WebSockets capped at 14 minutes; the request timeout sits above that.
gcloud run deploy "${SERVICE}" \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --source . \
  --port 8080 \
  --cpu 1 --memory 512Mi \
  --min-instances "${MIN_INSTANCES:-0}" --max-instances 1 \
  --concurrency 40 \
  --timeout 900 \
  --set-env-vars "GEMINI_LIVE_MODEL=${MODEL},GHARSAATHI_MAX_CALLS=3,GHARSAATHI_CALLS_PER_HOUR=${CALLS_PER_HOUR:-60}" \
  --set-secrets "GEMINI_API_KEY=gharsaathi-gemini-key:latest,GHARSAATHI_COORDINATOR_KEY=gharsaathi-coordinator-key:latest" \
  --allow-unauthenticated

URL="$(gcloud run services describe "${SERVICE}" --project "${PROJECT_ID}" --region "${REGION}" --format 'value(status.url)')"
echo "Deployed: ${URL}"
curl -fsS "${URL}/api/health" && echo
