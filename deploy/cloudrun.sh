#!/usr/bin/env bash
# Deploys GharSaathi (website + API + Gemini Live bridge) to Cloud Run as its own service.
#
# Prerequisites (once):
#   gcloud auth login && gcloud config set project <PROJECT_ID>
#   gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com aiplatform.googleapis.com
#   Secrets gharsaathi-gemini-key and gharsaathi-coordinator-key, readable by the runtime service account.
#   Runtime service account has roles/aiplatform.user on the Vertex project.
#
# Usage: deploy/cloudrun.sh
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-$(gcloud config get-value project 2>/dev/null)}"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-gharsaathi}"
MODEL="${GEMINI_LIVE_MODEL:-gemini-3.8-live}"
TAG="${CANDIDATE_TAG:-candidate}"

if [[ -z "${PROJECT_ID}" ]]; then
  echo "Set PROJECT_ID or run: gcloud config set project <PROJECT_ID>" >&2
  exit 1
fi

# The SQLite ledger and the call limits live in one instance's memory and disk, so run at most one.
# Live calls are WebSockets capped at 14 minutes; the request timeout sits above that.
# The browser agent runs headless Chromium in the same container, so it needs more memory.
gcloud run deploy "${SERVICE}" \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --source . \
  --port 8080 \
  --cpu 2 --memory 2Gi \
  --min-instances "${MIN_INSTANCES:-0}" --max-instances 1 \
  --concurrency 40 \
  --timeout 900 \
  --update-env-vars "GEMINI_LIVE_MODEL=${MODEL},GHARSAATHI_MAX_CALLS=3,GHARSAATHI_CALLS_PER_HOUR=${CALLS_PER_HOUR:-60},GHARSAATHI_AGENT_PROVIDER=vertex,GHARSAATHI_VERTEX_PROJECT=${GHARSAATHI_VERTEX_PROJECT:-${PROJECT_ID}},GHARSAATHI_VERTEX_LOCATION=${GHARSAATHI_VERTEX_LOCATION:-global}" \
  --set-secrets "GEMINI_API_KEY=gharsaathi-gemini-key:latest,GHARSAATHI_COORDINATOR_KEY=gharsaathi-coordinator-key:latest" \
  --no-traffic --tag "${TAG}" \
  --allow-unauthenticated

TARGET="$(gcloud run services describe "${SERVICE}" --project "${PROJECT_ID}" --region "${REGION}" --format=json | jq -er --arg tag "${TAG}" '.status.traffic[] | select(.tag==$tag) | [.url,.revisionName] | @tsv')"
IFS=$'\t' read -r URL REVISION <<<"${TARGET}"
echo "Candidate: ${REVISION} at ${URL} (public traffic unchanged)"
curl -fsS "${URL}/api/health" && echo
echo "After checking a booking workflow: gcloud run services update-traffic ${SERVICE} --project ${PROJECT_ID} --region ${REGION} --to-revisions ${REVISION}=100"
