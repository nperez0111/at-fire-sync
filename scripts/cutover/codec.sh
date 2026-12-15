#!/usr/bin/env bash
set -euo pipefail

# Hash committed paths, modes and blob IDs, independent of checkout location.
codec() {
  git -C "$1" ls-tree -r HEAD -- src/space lexicons | sha256sum | cut -d' ' -f1
}

converter=${1:?provide the operator checkout}
git -C "$converter" cat-file -e HEAD:scripts/convert.ts
git -C "$converter" cat-file -e HEAD:scripts/inventory.ts
codec_hash=$(codec .)
operator_hash=$(codec "$converter")
if [[ $codec_hash != "$operator_hash" ]]; then
  echo 'Server and converter src/space or lexicons differ; reconcile before maintenance.' >&2
  exit 1
fi
revision=$(git -C "$converter" rev-parse HEAD)
jq -n --arg converter "$revision" --arg codec "$codec_hash" '{$converter, $codec}'
