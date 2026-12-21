#!/usr/bin/env bash
set -euo pipefail

: "${PORTAINER_WEBHOOK_URL:?}"
[[ $GITHUB_REF == refs/heads/main ]]
curl_opts=(--silent --globoff --proto '=https')

status=$(curl "${curl_opts[@]}" --max-time 120 --request POST --output /dev/null \
  --write-out '%{http_code}' "$PORTAINER_WEBHOOK_URL")
[[ $status == 2?? ]]
for attempt in {1..18}; do
  sleep 5
  if curl "${curl_opts[@]}" --fail --max-time 5 https://at-fire-sync.nickthesick.com/health |
      jq -e '.ok == true' >/dev/null; then
    echo "Public health check passed after webhook" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done
echo '::error::Public health check failed. Keep traffic paused.'
exit 1
