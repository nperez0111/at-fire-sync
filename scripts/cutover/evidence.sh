#!/usr/bin/env bash
set -euo pipefail

# Local only. Keep all reports outside git; print only their combined fingerprint.
[[ $# == 5 ]] || {
  echo 'usage: evidence.sh CONVERTER CANDIDATE_JSON CHECK_REPORT DECISIONS READY_REPORT' >&2
  exit 1
}
for tree in . "$1"; do
  git -C "$tree" diff --quiet HEAD
  files=$(git -C "$tree" ls-files --others --exclude-standard)
  [[ -z $files ]]
done
expected=$(bash scripts/cutover/codec.sh "$1")
sha=$(git rev-parse HEAD)
jq -e --argjson expected "$expected" --arg sha "$sha" \
  '.sha == $sha and .codec == $expected.codec and .converter == $expected.converter' "$2" >/dev/null
[[ -s $4 ]]
before=$(awk -v mode=check -f scripts/cutover/inventory.awk "$3" | LC_ALL=C sort)
after=$(awk -v mode=ready -f scripts/cutover/inventory.awk "$5" | LC_ALL=C sort)
[[ $before == "$after" ]]
{
  jq -cS . "$2" | sha256sum
  for report in "$3" "$4" "$5"; do sha256sum < "$report"; done
} | sha256sum | cut -d' ' -f1
