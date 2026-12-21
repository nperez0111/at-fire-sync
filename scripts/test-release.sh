#!/usr/bin/env bash
set -euo pipefail

# Exercise the real release decisions with no network, registry or credentials.
release=$(cd "$(dirname "$0")" && pwd)/release.sh
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
export GITHUB_EVENT_NAME=push GITHUB_REF=refs/heads/main GITHUB_REPOSITORY=example/sync
export IMAGE=ghcr.io/example/sync GITHUB_STEP_SUMMARY=summary PORTAINER_WEBHOOK_URL=https://example.invalid/hook
GITHUB_SHA=$(printf '%064d' 1)
DIGEST="sha256:$(printf index | sha256sum | cut -d' ' -f1)"
export GITHUB_SHA DIGEST

gh() {
  [[ $* == 'api repos/example/sync/git/ref/heads/main --jq .object.sha' ||
     $* == "api repos/example/sync/commits/${GITHUB_REF#refs/tags/} --jq .sha" ]] || return 1
  if [[ -e moved ]]; then echo stale; return; fi
  echo "${TIP:-$GITHUB_SHA}"
}
docker() {
  case "$*" in
    'buildx imagetools create '*)
      echo "$*" >> writes
      printf '{"containerimage.descriptor":{"digest":"%s"}}' "${RESULT:-$DIGEST}" > published.json ;;
    'buildx imagetools inspect --raw ghcr.io/example/sync:main')
      printf '%s' "${INDEX:-index}"
      if [[ ${MOVED:-} ]]; then touch moved; fi ;;
    *) return 1 ;;
  esac
}
curl() {
  case "${!#}" in
    https://example.invalid/hook)
      [[ $* == *'--request POST'* ]] || return 1
      echo hook >> writes
      echo "${HOOK:-204}" ;;
    https://at-fire-sync.nickthesick.com/health)
      echo health >> writes
      printf '{"ok":%s}' "${OK:-true}" > health.json
      echo "${STATUS:-200}" ;;
    *) return 1 ;;
  esac
}
sleep() { :; }
export -f gh docker curl sleep
reject() {
  if bash "$release" "$1" >/dev/null 2>&1; then
    echo "Unexpected success: $GITHUB_EVENT_NAME $GITHUB_REF $1" >&2
    exit 1
  fi
}
GITHUB_EVENT_NAME=pull_request reject publish
GITHUB_EVENT_NAME=schedule reject deploy
GITHUB_EVENT_NAME=workflow_dispatch reject deploy
GITHUB_REF=refs/heads/topic reject publish
GITHUB_REF=refs/tags/v1.0.0-rc1 reject publish
GITHUB_REF=refs/tags/v1.0.0 reject deploy
GITHUB_SHA=short reject publish
TIP=stale reject publish
TIP=stale reject deploy
DIGEST=sha256:bad reject publish
INDEX=changed reject deploy
MOVED=yes reject deploy
rm moved
[[ ! -e writes ]]

GITHUB_REF=refs/tags/v1.2.3 bash "$release" publish
[[ $(tail -1 writes) == *" -t $IMAGE:1.2.3 -t $IMAGE:1.2 -t $IMAGE:latest $IMAGE@$DIGEST" ]]
[[ $(cat writes) != *:main* ]]
RESULT=wrong reject publish
bash "$release" check
bash "$release" publish
[[ $(tail -1 writes) == *" -t $IMAGE:sha-$GITHUB_SHA -t $IMAGE:main $IMAGE@$DIGEST" ]]
HOOK=500 reject deploy
[[ $(tail -1 writes) == hook ]]
OK=false reject deploy
STATUS=503 reject deploy
[[ ! -e summary ]]
: > writes
bash "$release" deploy
[[ $(cat writes) == $'hook\nhealth' && -s summary ]]
