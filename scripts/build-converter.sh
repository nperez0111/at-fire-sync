#!/usr/bin/env bash
set -euo pipefail

# Run at the operator checkout root. Pin the recipe along with the codec.
revision=${1:?provide the full approved converter commit}
[[ $(git rev-parse --verify 'HEAD^{commit}') == "$revision" ]] || {
  echo 'Expected the approved converter commit at HEAD' >&2
  exit 1
}
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
git archive "$revision" -- package.json pnpm-lock.yaml pnpm-workspace.yaml patches \
  tsconfig.standalone.json src packages/client scripts/Converter.Dockerfile 'scripts/*.ts' \
  test/convert.test.ts test/inventory.test.ts |
  tar -xf - -C "$context"

docker build --platform linux/amd64 --file "$context/scripts/Converter.Dockerfile" \
  --label "org.opencontainers.image.revision=$revision" \
  --tag "afs-converter:$revision" "$context"
