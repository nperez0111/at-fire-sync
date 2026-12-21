#!/usr/bin/env bash
set -euo pipefail
image=${1:?provide the converter image ID}
[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}} {{.Id}}' "$image") == "linux/amd64 $image" ]]
run=(docker run --rm --pull=never --platform linux/amd64 --network none)
"${run[@]}" --entrypoint node "$image" node_modules/vitest/vitest.mjs run \
  test/convert.test.ts test/inventory.test.ts --testTimeout=60000

# Exercise the real entrypoint guard without passing host environment or data.
status=0
output=$("${run[@]}" "$image" check 2>&1) || status=$?
[[ $status == 1 && $output == *'Conversion stopped.'* ]] || {
  echo "Unexpected unconfigured check (exit $status): $output" >&2
  exit 1
}
echo 'Unconfigured check refused as expected.'
