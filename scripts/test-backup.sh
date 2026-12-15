#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
source_project="backup-test-$(node -p 'crypto.randomUUID()')"
target="${source_project}-restore"
cleanup() {
  docker rm -f "$source_project" >/dev/null 2>&1 || true
  rm -rf -- "$tmp"
  docker volume rm "${source_project}_sync" "${target}_sync" >/dev/null 2>&1 || true
}
trap cleanup EXIT
reject() {
  if "$@"; then echo "Unexpected success: $*" >&2; exit 1; fi
}
export COMPOSE_PROJECT_NAME=$source_project AGE_IDENTITY=$tmp/identity
age-keygen -o "$AGE_IDENTITY"
AGE_RECIPIENT=$(age-keygen -y "$AGE_IDENTITY")
DB_ENCRYPTION_KEY=$(node -p 'crypto.randomBytes(32).toString("hex")')
export AGE_RECIPIENT DB_ENCRYPTION_KEY
archive=$tmp/state.age
tool=(bash scripts/backup.sh)
ORIGIN=https://sync.example.org docker compose config --quiet
docker volume create "${source_project}_sync" >/dev/null
helper=(docker run --network none --rm)
node --input-type=module - "$tmp/service.sqlite" <<'JS'
import { generateKeyPairSync } from 'node:crypto'
import { keys } from './src/core/keys.ts'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
await store.set(keys.oauthSigningKey, {
  ...privateKey.export({ format: 'jwk' }), kid: 'sync-1', key_ops: ['sign'], alg: 'ES256',
}, 'permanent')
await store.set('fixture', { value: 'restored' })
store.db.close()
JS
"${helper[@]}" -i -v "${source_project}_sync:/data" node:26-alpine \
  sh -c 'cat > /data/service.sqlite' < "$tmp/service.sqlite"
"${tool[@]}" backup "$tmp/clean.age"
"${tool[@]}" verify "$tmp/clean.age"
reject env -u DB_ENCRYPTION_KEY "${tool[@]}" verify "$tmp/clean.age"
DB_ENCRYPTION_KEY=invalid reject "${tool[@]}" verify "$tmp/clean.age"
wrong=$(node -p 'crypto.randomBytes(32).toString("hex")')
DB_ENCRYPTION_KEY=$wrong reject "${tool[@]}" backup "$tmp/wrong.age"
test ! -e "$tmp/wrong.age"

# Freeze the files before close can checkpoint the second commit.
mkdir "$tmp/crash"
node --input-type=module - "$tmp" <<'JS'
import { copyFileSync } from 'node:fs'
import { Store } from './src/core/store.ts'
const dir = process.argv[2]
const store = new Store(`${dir}/service.sqlite`)
store.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=0')
await store.set('wal-only', { value: 'committed' })
for (const suffix of ['', '-wal', '-shm']) {
  copyFileSync(`${dir}/service.sqlite${suffix}`, `${dir}/crash/service.sqlite${suffix}`)
}
store.db.close()
JS
test -s "$tmp/crash/service.sqlite-wal"
source_mount="${source_project}_sync:/data"
"${helper[@]}" -v "$source_mount" node:26-alpine touch /data/service.sqlite-journal
reject "${tool[@]}" backup "$tmp/journal.age"
reject "${tool[@]}" backup-live "$tmp/live-journal.age"
"${helper[@]}" -v "$source_mount" node:26-alpine sh -ec \
  'rm /data/service.sqlite-journal; ln -s missing /data/service.sqlite-wal'
reject "${tool[@]}" backup "$tmp/symlink.age"
reject "${tool[@]}" backup-live "$tmp/live-symlink.age"
"${helper[@]}" -v "$source_mount" node:26-alpine rm /data/service.sqlite-wal
tar cf - -C "$tmp/crash" service.sqlite service.sqlite-wal service.sqlite-shm |
  "${helper[@]}" -i -v "$source_mount" node:26-alpine tar xf - -C /data
"${tool[@]}" backup "$archive"
"${helper[@]}" -v "$source_mount:ro" node:26-alpine \
  tar cf - -C /data service.sqlite service.sqlite-wal service.sqlite-shm > "$tmp/source.tar"
for file in service.sqlite service.sqlite-wal service.sqlite-shm; do
  tar xOf "$tmp/source.tar" "$file" | cmp - "$tmp/crash/$file"
done
reject "${tool[@]}" backup "$archive"
"${tool[@]}" verify "$archive"
mkdir "$tmp/cold"
age -d -i "$AGE_IDENTITY" "$archive" | tar xf - -C "$tmp/cold"
node --input-type=module - "$tmp/cold/service.sqlite" <<'JS'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
if ((await store.get('wal-only'))?.value !== 'committed') throw new Error('Missing cold WAL commit')
store.db.close()
JS

# Commit a deletion only to WAL, then keep a second deletion uncommitted.
"${helper[@]}" -d --name "$source_project" -v "$source_mount" node:26-alpine node -e '
  const db = new (require("node:sqlite").DatabaseSync)("/data/service.sqlite")
  db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint=0")
  const remove = db.prepare("DELETE FROM kv WHERE k=?")
  remove.run("fixture")
  db.exec("BEGIN IMMEDIATE")
  remove.run("wal-only")
  require("node:fs").writeFileSync("/tmp/ready", "")
  setInterval(() => {}, 1000)
' >/dev/null
docker exec "$source_project" sh -ec '
  for i in $(seq 1 50); do
    if test -f /tmp/ready; then test -s /data/service.sqlite-wal; exit; fi
    sleep 0.1
  done
  exit 1
'
reject "${tool[@]}" backup "$tmp/active.age"
archive=$tmp/live.age
"${tool[@]}" backup-live "$archive"
docker exec "$source_project" test -s /data/service.sqlite-wal
reject "${tool[@]}" backup-live "$archive"
"${tool[@]}" verify "$archive"
head -c -1 "$archive" > "$tmp/truncated.age"
reject "${tool[@]}" verify "$tmp/truncated.age"
export COMPOSE_PROJECT_NAME=$target
age -d -i "$AGE_IDENTITY" "$archive" > "$tmp/live.tar"
[[ $(tar tf "$tmp/live.tar") == service.sqlite ]]
tar xf "$tmp/live.tar" -C "$tmp"
DB_ENCRYPTION_KEY=$wrong reject "${tool[@]}" verify "$archive"
DB_ENCRYPTION_KEY=$wrong reject "${tool[@]}" restore "$archive"
mkdir "$tmp/bad"
cp "$tmp/service.sqlite" "$tmp/bad/service.sqlite"
node --input-type=module - "$tmp/bad/service.sqlite" <<'JS'
import { keys } from './src/core/keys.ts'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
await store.del(keys.oauthSigningKey)
store.db.close()
JS
tar cf - -C "$tmp/bad" service.sqlite | age -r "$AGE_RECIPIENT" > "$tmp/bad.age"
reject "${tool[@]}" restore "$tmp/bad.age"
printf 'not SQLite' > "$tmp/bad/service.sqlite"
tar cf - -C "$tmp/bad" service.sqlite | age -r "$AGE_RECIPIENT" > "$tmp/bad.age"
reject "${tool[@]}" restore "$tmp/bad.age"
"${tool[@]}" restore "$archive"
reject "${tool[@]}" restore "$archive"
# Inspect the volume inside the helper container.
# shellcheck disable=SC2016
"${helper[@]}" --user 1000:1000 -v "${target}_sync:/data" \
  node:26-alpine sh -ec '
    test -w /data && test -w /data/service.sqlite
    test "$(ls -A /data)" = service.sqlite
    cat /data/service.sqlite
  ' | cmp - "$tmp/service.sqlite"
node --input-type=module - "$tmp/service.sqlite" <<'JS'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
if ((await store.get('wal-only'))?.value !== 'committed') throw new Error('Missing WAL commit')
if (await store.get('fixture')) throw new Error('Missing live WAL deletion')
store.db.close()
JS
echo 'Isolated recovery passed'
