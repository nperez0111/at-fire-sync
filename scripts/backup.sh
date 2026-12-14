#!/usr/bin/env bash
# Variables in sh -ec snippets expand inside the helper container.
# shellcheck disable=SC2016
set +x
set -euo pipefail
umask 077
die() { echo "$*" >&2; exit 1; }
[[ $# == 2 ]] || die 'Usage: backup.sh {backup-live|backup|verify|restore} FILE.age'
[[ ${DB_ENCRYPTION_KEY:-} =~ ^[0-9a-fA-F]{64}$ ]] || die 'Set DB_ENCRYPTION_KEY to 64 hexadecimal digits'
script_dir=$(cd "$(dirname "$0")" && pwd)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
validate() { (cd "$stage" && node "$script_dir/validate-backup.mjs"); }

if [[ $1 != verify ]]; then
  project=${COMPOSE_PROJECT_NAME:?Set the explicit Compose project name}
  [[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || die 'Invalid Compose project name'
  data=${project}_sync
  helper=(docker run --rm --network none --read-only)
fi

case $1 in
  backup-live|backup)
    : "${AGE_RECIPIENT:?Set the age public recipient}"
    docker volume inspect "$data" >/dev/null
    if [[ $1 == backup ]]; then
      active=$(docker ps -q --filter "volume=$data")
      [[ -z $active ]] || die "Stop containers using $data first"
    fi
    "${helper[@]}" -v "$data:/data:ro" --tmpfs /stage node:26-alpine sh -ec '
      mode=$1
      test -f /data/service.sqlite && test ! -L /data/service.sqlite || exit 1
      set -- data/service.sqlite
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
        set -- stage/service.sqlite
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
    tar cf - -C "$stage" service.sqlite | age -r "$AGE_RECIPIENT" > "$stage/encrypted"
    # Publish only complete ciphertext, without replacing an earlier backup.
    output=$(mktemp -- "$2.partial.XXXXXXXX")
    trap 'rm -rf -- "$stage" "$output"' EXIT
    cp -- "$stage/encrypted" "$output"
    ln -T -- "$output" "$2"
    ;;
  verify|restore)
    age -d -i "${AGE_IDENTITY:?Set the age identity file}" < "$2" > "$stage/archive"
    # Never extract paths, symlinks, permissions or ownership from an input archive.
    tar -xOf "$stage/archive" service.sqlite > "$stage/service.sqlite"
    validate
    if [[ $1 == restore ]]; then
      volumes=$(docker volume ls -q)
      if grep -Fxq "$data" <<< "$volumes"; then die "Refusing existing volume $data"; fi
      docker volume create --label "com.docker.compose.project=$project" \
        --label com.docker.compose.volume=sync "$data" >/dev/null
      "${helper[@]}" -i -v "$data:/data" node:26-alpine sh -ec '
        test -z "$(ls -A /data)"
        umask 077
        cat > /data/service.sqlite
        chown 1000:1000 /data /data/service.sqlite
      ' < "$stage/service.sqlite"
    fi
    ;;
  *) die 'Expected backup-live, backup, verify or restore' ;;
esac
echo "$1 succeeded"
