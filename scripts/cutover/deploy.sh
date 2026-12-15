#!/usr/bin/env bash
set -euo pipefail

: "${PORTAINER_WEBHOOK_URL:?}" "${PORTAINER_API_KEY:?}" "${DOCKER_API:?}" "${PROJECT:?}"
[[ $GITHUB_REF == refs/heads/main && $DOCKER_API =~ ^https://[^/]+/api/endpoints/[0-9]+/docker$ ]]
curl_opts=(--silent --globoff --proto '=https')
containers() {
  curl "${curl_opts[@]}" --fail --max-time 10 --header "X-API-Key: $PORTAINER_API_KEY" \
    "$DOCKER_API/containers/json"
}

# Verify read access before changing tags. Never print container metadata.
containers | jq -e 'type == "array"' >/dev/null
if [[ ${1:-} == preflight ]]; then exit 0; fi

status=$(curl "${curl_opts[@]}" --max-time 120 --request POST --output /dev/null \
  --write-out '%{http_code}' "$PORTAINER_WEBHOOK_URL")
[[ $status == 2?? ]]
for attempt in {1..18}; do
  sleep 5
  if containers | jq -e --slurpfile candidate candidate.json -f scripts/cutover/running.jq >/dev/null &&
    curl "${curl_opts[@]}" --fail --max-time 5 https://at-fire-sync.nickthesick.com/health |
      jq -e '.ok == true' >/dev/null; then
    echo "Verified running $DIGEST at $GITHUB_SHA" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done
echo '::error::Pinned healthy runtime not verified. Keep traffic paused.'
exit 1
