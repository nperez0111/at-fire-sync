#!/usr/bin/env bash
set -euo pipefail

dir=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"

export GITHUB_REPOSITORY=example/test GITHUB_REF=refs/heads/main GITHUB_RUN_ID=99 GITHUB_RUN_ATTEMPT=1
export CI_RUN=123 CI_ATTEMPT=1 PROJECT=production
export GITHUB_SHA INVENTORY DIGEST
GITHUB_SHA=$(printf 'a%.0s' {1..64})
INVENTORY=$(printf 'b%.0s' {1..64})
DIGEST=sha256:$(printf 'c%.0s' {1..64})
jq -n '{sha:env.GITHUB_SHA, converter:env.GITHUB_SHA, codec:env.INVENTORY,
  run:"123", attempt:"1", digest:env.DIGEST, ref:env.GITHUB_REF, image:"ghcr.io/example/test",
  amd64:("sha256:"+env.INVENTORY), arm64:("sha256:"+env.INVENTORY)}' > candidate.json
approval() { bash "$dir/approval.sh"; }
approved=$(approval)
[[ $approved =~ ^[a-f0-9]{64}$ ]]
cp candidate.json original.json
jq '.converter |= .[:40]' original.json > candidate.json
if approval; then exit 1; fi
mv original.json candidate.json
[[ $(GITHUB_RUN_ATTEMPT=2 approval) != "$approved" ]]
[[ $(INVENTORY=${DIGEST#*:} approval) != "$approved" ]]
if GITHUB_REF=refs/heads/feature approval || GITHUB_SHA=wrong approval ||
  DIGEST=sha256:$INVENTORY approval || CI_RUN=999 approval; then exit 1; fi

jq '[{Image:(.image+":main"), ImageID:.amd64, State:"running", Status:"Up (healthy)",
  Labels:{"com.docker.compose.project":"production", "com.docker.compose.service":"sync",
    "org.opencontainers.image.revision":.sha}}]' candidate.json > running.json
verify() {
  jq "$1" running.json | jq -e --slurpfile candidate candidate.json -f "$dir/running.jq" >/dev/null
}
verify '.'
for bad in '[]' '.+.' '.[0].Labels["org.opencontainers.image.revision"]="old"' '.[0].Image="ghcr.io/example/test:latest"' '.[0].Image="old"' '.[0].ImageID="other"' '.[0].Status="Up (unhealthy)"'; do
  if verify "$bad"; then exit 1; fi
done

cat > ready <<'EOF'
live-batches 0
inventory-v1 ready all scope links 2 journals 0 resets 0
a binding first journal false
b binding second journal false
b deferred missing-scope
a current
EOF
inventory() { awk -v mode="$1" -f "$dir/inventory.awk" | sort; }
baseline=$(inventory ready < ready)
check=$(sed 's/ready all/check all/;s/current/ready/' ready | inventory check)
[[ $baseline == "$check" ]]
changed=$(sed 's/missing-scope/missing-grant/' ready | inventory ready)
[[ $baseline != "$changed" ]]
for bad in 's/current/empty/' 's/current/ready/' 's/current/verified/' 's/batches 0/batches 1/' 's/journals 0/journals 1/' '1d' '$d'; do
  if sed "$bad" ready | inventory ready >/dev/null; then exit 1; fi
done
if sed 's/ready all/check all/;s/current/empty/' ready | inventory check >/dev/null; then exit 1; fi
