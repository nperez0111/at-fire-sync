#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
source_project="backup-test-$(node -p 'crypto.randomUUID()')"
target="${source_project}-restore"
cleanup() {
  rm -rf -- "$tmp"
  docker volume rm "$source_project"_sync{,-key} "$target"_sync{,-key} >/dev/null 2>&1 || true
}
trap cleanup EXIT
reject() {
  if "$@"; then echo "Unexpected success: $*" >&2; exit 1; fi
}
export COMPOSE_PROJECT_NAME=$source_project AGE_IDENTITY=$tmp/identity
age-keygen -o "$AGE_IDENTITY"
AGE_RECIPIENT=$(age-keygen -y "$AGE_IDENTITY")
export AGE_RECIPIENT
archive=$tmp/state.age
tool=(bash scripts/backup.sh)
docker compose config --quiet
sh init-keys.sh
docker volume create "${source_project}_sync" >/dev/null
helper=(docker run --network none --rm)
"${helper[@]}" -v "${source_project}_sync-key:/keys:ro" node:24-alpine cat /keys/db.key > "$tmp/db.key"
DB_KEY_FILE=$tmp/db.key node --input-type=module - "$tmp/service.sqlite" <<'JS'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
store.set('fixture', { value: 'restored' })
store.db.close()
JS
"${helper[@]}" -i -v "${source_project}_sync:/data" node:24-alpine \
  sh -c 'cat > /data/service.sqlite' < "$tmp/service.sqlite"
"${tool[@]}" backup "$tmp/clean.age"
"${tool[@]}" verify "$tmp/clean.age"

# Freeze the files before close can checkpoint the second commit.
mkdir "$tmp/crash"
DB_KEY_FILE=$tmp/db.key node --input-type=module - "$tmp" <<'JS'
import { copyFileSync } from 'node:fs'
import { Store } from './src/core/store.ts'
const dir = process.argv[2]
const store = new Store(`${dir}/service.sqlite`)
store.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=0')
store.set('wal-only', { value: 'committed' })
for (const suffix of ['', '-wal', '-shm']) {
  copyFileSync(`${dir}/service.sqlite${suffix}`, `${dir}/crash/service.sqlite${suffix}`)
}
store.db.close()
JS
test -s "$tmp/crash/service.sqlite-wal"
source_mount="${source_project}_sync:/data"
"${helper[@]}" -v "$source_mount" node:24-alpine touch /data/service.sqlite-journal
reject "${tool[@]}" backup "$tmp/journal.age"
"${helper[@]}" -v "$source_mount" node:24-alpine sh -ec \
  'rm /data/service.sqlite-journal; ln -s missing /data/service.sqlite-wal'
reject "${tool[@]}" backup "$tmp/symlink.age"
"${helper[@]}" -v "$source_mount" node:24-alpine rm /data/service.sqlite-wal
tar cf - -C "$tmp/crash" service.sqlite service.sqlite-wal service.sqlite-shm |
  "${helper[@]}" -i -v "$source_mount" node:24-alpine tar xf - -C /data
"${tool[@]}" backup "$archive"
"${helper[@]}" -v "$source_mount:ro" node:24-alpine \
  tar cf - -C /data service.sqlite service.sqlite-wal service.sqlite-shm > "$tmp/source.tar"
for file in service.sqlite service.sqlite-wal service.sqlite-shm; do
  tar xOf "$tmp/source.tar" "$file" | cmp - "$tmp/crash/$file"
done
reject "${tool[@]}" backup "$archive"
"${tool[@]}" verify "$archive"
head -c -1 "$archive" > "$tmp/truncated.age"
reject "${tool[@]}" verify "$tmp/truncated.age"
export COMPOSE_PROJECT_NAME=$target
age -d -i "$AGE_IDENTITY" "$archive" | tar xf - -C "$tmp"
[[ ! -e $tmp/service.sqlite-wal && ! -e $tmp/service.sqlite-shm ]]
for file in db.key oauth.jwk service.sqlite; do
  mv "$tmp/$file" "$tmp/original"
  printf '%064d' 0 > "$tmp/$file"
  tar cf - -C "$tmp" db.key oauth.jwk service.sqlite | age -r "$AGE_RECIPIENT" > "$tmp/bad.age"
  reject "${tool[@]}" restore "$tmp/bad.age"
  mv "$tmp/original" "$tmp/$file"
done
"${tool[@]}" restore "$archive"
reject "${tool[@]}" restore "$archive"
"${helper[@]}" --user 1000:1000 -v "${target}_sync:/data" -v "${target}_sync-key:/keys:ro" \
  node:24-alpine sh -ec '
    test -w /data && test -w /data/service.sqlite && test -r /keys/db.key && test -r /keys/oauth.jwk
    tar cf - -C / data/service.sqlite keys/db.key keys/oauth.jwk
  ' > "$tmp/restored.tar"
for file in db.key oauth.jwk service.sqlite; do
  tar xOf "$tmp/restored.tar" --wildcards "*/$file" | cmp - "$tmp/$file"
done
DB_KEY_FILE=$tmp/db.key node --input-type=module - "$tmp/service.sqlite" <<'JS'
import { Store } from './src/core/store.ts'
const store = new Store(process.argv[2])
if (store.get('wal-only')?.value !== 'committed') throw new Error('Missing WAL commit')
store.db.close()
JS
echo 'Isolated recovery passed'
