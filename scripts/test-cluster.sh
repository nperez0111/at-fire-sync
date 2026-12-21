#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Only loopback exists in this namespace. No host paths, ports or inherited DB settings.
pg=$(docker run -d --network none --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=cluster_test postgres:16-alpine)
trap 'docker rm -fv "$pg" >/dev/null' EXIT
docker exec "$pg" timeout 60 sh -ec '
  until pg_isready -q -h 127.0.0.1 -U postgres -d cluster_test; do sleep 0.2; done
'

# Stream the installed workspace subset so this works with a sibling Docker daemon.
runner=test/e2e/cluster/replicas.ts
tar cf - package.json tsconfig.json src shared packages/client/*.ts "$runner" test/support node_modules |
  docker run --rm -i --network "container:$pg" -w /app \
    -e DATABASE_URL=postgres://postgres@127.0.0.1:5432/cluster_test \
    -e DB_ENCRYPTION_KEY="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")" \
    node:26-bookworm-slim sh -ec 'tar xf -; exec timeout 90 node --import tsx "$1"' sh "$runner"
