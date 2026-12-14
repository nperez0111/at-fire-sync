#!/usr/bin/env bash
# Variables in sh -ec snippets expand inside the helper container.
# shellcheck disable=SC2016
set -euo pipefail
umask 077
die() { echo "$*" >&2; exit 1; }
[[ $# == 2 ]] || die 'Usage: backup.sh {backup-live|backup|verify|restore} FILE.age'
script_dir=$(cd "$(dirname "$0")" && pwd)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
files=(service.sqlite db.key oauth.jwk)
validate() { (cd "$stage" && node "$script_dir/validate-backup.mjs"); }

if [[ $1 != verify ]]; then
  project=${COMPOSE_PROJECT_NAME:?Set the explicit Compose project name}
  [[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die 'Invalid Compose project name'
  data=${project}_sync
  keys=${project}_sync-key
  helper=(docker run --rm --network none --read-only)
fi

case $1 in
  backup-live|backup)
    : "${AGE_RECIPIENT:?Set the age public recipient}"
    docker volume inspect "$data" "$keys" >/dev/null
    if [[ $1 == backup ]]; then
      for vol in "$data" "$keys"; do
        active=$(docker ps -q --filter "volume=$vol")
        [[ -z $active ]] || die "Stop containers using $vol first"
      done
    fi
    "${helper[@]}" -v "$data:/data:ro" -v "$keys:/keys:ro" --tmpfs /stage node:24-alpine sh -ec '
      mode=$1
      for f in /data/service.sqlite /keys/db.key /keys/oauth.jwk; do
        test -f "$f" && test ! -L "$f" || exit 1
      done
      set -- data/service.sqlite keys/db.key keys/oauth.jwk
      for f in /data/service.sqlite-*; do
        if test ! -e "$f" && test ! -L "$f"; then continue; fi
        test -f "$f" && test ! -L "$f" || { echo "Unsafe SQLite sidecar" >&2; exit 1; }
        case "$f" in
          /data/service.sqlite-wal) set -- "$@" data/service.sqlite-wal ;;
          /data/service.sqlite-shm) ;; # SQLite rebuilds the index in staging.
          *) echo "Unexpected SQLite sidecar; recover database first" >&2; exit 1 ;;
        esac
      done
      if test "$mode" = backup-live; then
        node --input-type=module <<JS
import { DatabaseSync, backup } from "node:sqlite"
const db = new DatabaseSync("/data/service.sqlite", { readOnly: true })
try {
  // Pin one read snapshot across all backup steps while WAL writers continue.
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; BEGIN; SELECT count(*) FROM sqlite_schema")
  await backup(db, "/stage/service.sqlite")
} finally {
  db.close()
}
JS
        set -- stage/service.sqlite keys/db.key keys/oauth.jwk
      fi
      tar cf - -C / "$@"
    ' sh "$1" | tar xf - --strip-components=1 --no-same-owner -C "$stage"
    if [[ -s $stage/service.sqlite-wal ]]; then
      chmod 600 "$stage/service.sqlite" "$stage/service.sqlite-wal"
      node --input-type=module - "$stage/service.sqlite" <<'JS'
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync(process.argv[2])
db.exec('PRAGMA trusted_schema=OFF')
const { busy, log, checkpointed } = db.prepare('PRAGMA wal_checkpoint(FULL)').get()
db.close()
if (busy || log <= 0 || log !== checkpointed) throw new Error('Incomplete or unreadable SQLite WAL')
JS
    fi
    # Validate exactly the standalone database that will be archived.
    rm -f -- "$stage/service.sqlite-wal" "$stage/service.sqlite-shm"
    validate
    tar cf - -C "$stage" "${files[@]}" | age -r "$AGE_RECIPIENT" > "$stage/encrypted"
    # Publish only complete ciphertext, without replacing an earlier backup.
    output=$(mktemp -- "$2.partial.XXXXXXXX")
    trap 'rm -rf -- "$stage" "$output"' EXIT
    cp -- "$stage/encrypted" "$output"
    ln -T -- "$output" "$2"
    ;;
  verify|restore)
    age -d -i "${AGE_IDENTITY:?Set the age identity file}" < "$2" > "$stage/archive"
    # Never extract paths, symlinks, permissions or ownership from an input archive.
    for file in "${files[@]}"; do
      tar -xOf "$stage/archive" "$file" > "$stage/$file"
    done
    validate
    if [[ $1 == restore ]]; then
      volumes=$(docker volume ls -q)
      for vol in "$data" "$keys"; do
        if grep -Fxq "$vol" <<< "$volumes"; then die "Refusing existing volume $vol"; fi
      done
      docker volume create --label "com.docker.compose.project=$project" \
        --label com.docker.compose.volume=sync "$data" >/dev/null
      docker volume create "$keys" >/dev/null
      tar cf - -C "$stage" "${files[@]}" |
        "${helper[@]}" -i -v "$data:/data" -v "$keys:/keys" --tmpfs /stage node:24-alpine sh -ec '
          test -z "$(ls -A /data)" && test -z "$(ls -A /keys)" || exit 1
          cd /stage
          tar xf -
          chown 1000:1000 /data
          install -o 1000 -g 1000 -m 400 db.key oauth.jwk /keys/
          install -o 1000 -g 1000 -m 600 service.sqlite /data/
        '
    fi
    ;;
  *) die 'Expected backup-live, backup, verify or restore' ;;
esac
echo "$1 succeeded"
