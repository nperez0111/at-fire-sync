#!/usr/bin/env bash
set -euo pipefail
runtime="$(dirname "$0")/../test/e2e/runtime"

# Test Nitro's actual production route table without using a PDS or host volumes.
docker run --rm -i --network none --read-only --tmpfs /data:mode=1777 \
  -e HOST=127.0.0.1 \
  -e ORIGIN=https://sync.example.org -e DB=:memory: -e PORT=8000 \
  "${1:-at-fire-sync:local}" sh -ec '
    node .output/server/index.mjs &
    exec node --input-type=module
  ' < "$runtime/http-smoke.mjs"

# Large Sync replies use an unnamed SQLite database. Force pages past its
# cache to exercise the image's temporary storage with a read-only root.
docker run --rm -i --network none --read-only --tmpfs /data:mode=1777 \
  "${1:-at-fire-sync:local}" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('')
try {
  db.exec(`PRAGMA cache_size=-512;
    PRAGMA journal_mode=OFF;
    CREATE TABLE records(body BLOB);
    INSERT INTO records VALUES (zeroblob(4194304))`)
  assert.equal(db.prepare('SELECT length(body) AS bytes FROM records').get().bytes, 4194304)
} finally {
  db.close()
}
JS

# A Host header alone must never become the Firefox account server address.
docker run --rm -i --network none --read-only --tmpfs /data:mode=1777 \
  -e PORT=8000 "${1:-at-fire-sync:local}" node --input-type=module \
  < "$runtime/missing-origin.mjs"

# Start two copies of the actual bundle simultaneously on a fresh PostgreSQL
# database. Sharing a signing key is essential when OAuth requests change hosts.
pg=$(docker run -d --network none --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=replicas postgres:16-alpine)
trap 'docker rm -fv "$pg" >/dev/null' EXIT
docker exec "$pg" timeout 60 sh -ec '
  until pg_isready -q -h 127.0.0.1 -U postgres -d replicas; do sleep 0.2; done
'
docker run --rm -i --network "container:$pg" --read-only --tmpfs /data:mode=1777 \
  -e HOST=127.0.0.1 \
  -e ORIGIN=https://sync.example.org -e DATABASE_URL=postgres://postgres@127.0.0.1:5432/replicas \
  -e DB_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  "${1:-at-fire-sync:local}" sh -ec '
    PORT=8001 node .output/server/index.mjs &
    PORT=8002 node .output/server/index.mjs &
    exec node --input-type=module
  ' <<'JS'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
const signal = AbortSignal.timeout(20000)
async function jwks(port) {
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/jwks.json`, { signal })
      assert.equal(response.status, 200)
      const { keys } = await response.json()
      assert.ok(keys[0].x && keys[0].y)
      return keys
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error
      await delay(100)
    }
  }
}
const [a, b] = await Promise.all([jwks(8001), jwks(8002)])
assert.deepEqual(a, b)
console.log('Replicas booted with one shared OAuth signing key.')
JS
