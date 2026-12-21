#!/usr/bin/env bash
set -euo pipefail

[[ $GITHUB_EVENT_NAME == push && $GITHUB_SHA =~ ^[a-f0-9]{64}$ ]]
[[ $IMAGE == "ghcr.io/$GITHUB_REPOSITORY" ]]
tags=(-t "$IMAGE:sha-$GITHUB_SHA")
if [[ $GITHUB_REF == refs/heads/main ]]; then
  tags+=(-t "$IMAGE:main")
elif [[ $GITHUB_REF =~ ^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  version=${GITHUB_REF#refs/tags/v}
  tags+=(-t "$IMAGE:$version" -t "$IMAGE:${version%.*}" -t "$IMAGE:latest")
else
  exit 1
fi

# A queued job or rerun can outlive its ref. Check again at each write boundary.
current() {
  local tip
  if [[ $GITHUB_REF == refs/heads/main ]]; then
    tip=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
  else
    # Resolve annotated tags to their commits.
    tip=$(gh api "repos/$GITHUB_REPOSITORY/commits/${GITHUB_REF#refs/tags/}" --jq .sha)
  fi
  [[ $tip == "$GITHUB_SHA" ]] || { echo '::error::Release ref moved'; exit 1; }
}
current
[[ $1 != check ]] || exit 0
[[ $DIGEST =~ ^sha256:[a-f0-9]{64}$ ]]
if [[ $1 == publish ]]; then
  docker buildx imagetools create --metadata-file published.json "${tags[@]}" "$IMAGE@$DIGEST"
  jq -e --arg digest "$DIGEST" '."containerimage.descriptor".digest == $digest' published.json >/dev/null
  exit 0
fi

[[ $1 == deploy && $GITHUB_REF == refs/heads/main ]]
[[ ${PORTAINER_WEBHOOK_URL:?} == https://* ]]
published=$(docker buildx imagetools inspect --raw "$IMAGE:main" | sha256sum | cut -d' ' -f1)
[[ sha256:$published == "$DIGEST" ]]
current
curl_opts=(--silent --globoff --proto '=https')

status=$(curl "${curl_opts[@]}" --max-time 120 --request POST --output /dev/null \
  --write-out '%{http_code}' "$PORTAINER_WEBHOOK_URL")
[[ $status == 2?? ]]
for attempt in {1..18}; do
  sleep 5
  if status=$(curl "${curl_opts[@]}" --max-time 5 --output health.json --write-out '%{http_code}' \
      https://at-fire-sync.nickthesick.com/health) && [[ $status == 200 ]] &&
      jq -se 'length == 1 and .[0].ok == true' health.json >/dev/null; then
    echo "Public health check passed after webhook (probe $attempt)" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done
echo '::error::Public health check failed. Inspect the running revision before retrying.'
exit 1
