#!/usr/bin/env bash
set -euo pipefail

# Test Nitro's actual production route table without using a PDS or host volumes.
docker run --rm -i --network none \
  -e ORIGIN=https://sync.example.org -e DB=:memory: -e PORT=8000 \
  "${1:-at-fire-sync:local}" sh -ec '
    node .output/server/index.mjs &
    exec node --input-type=module
  ' < "$(dirname "$0")/test-image.mjs"
