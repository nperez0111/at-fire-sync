# One-shot SQLite converter on an amd64 bastion

## Before the freeze (connected builder)

Use a clean detached operator checkout at the full converter SHA verified by
[cutover](../docs/cutover.md). Run from its root in Bash. The build archives only the
approved Git objects (including the Dockerfile, lockfile, workspace, Zod patch
and fixtures). No checkout dependencies or secrets are
needed. Use a native amd64 builder or one with amd64 emulation.

```bash
set -euo pipefail
umask 077
helpers=$PWD/scripts
revision=... # full converter SHA from the verified artifact
bash "$helpers/build-converter.sh" "$revision"
image=$(docker image inspect -f '{{.Id}}' "afs-converter:$revision")
bash "$helpers/rehearse-converter.sh" "$image"
docker save -o converter.tar "afs-converter:$revision"
sha256sum converter.tar
printf 'converter=%s image=%s\n' "$revision" "$image"
```

Record the archive checksum, revision and image ID independently. The base is
pinned by digest; the package manager version comes from `package.json` and the
install uses the frozen lock with lifecycle scripts disabled. Keep this exact
archive through cleanup and retries; a rebuild need not be byte-identical.

## Offline rehearsal on the bastion

Transfer the archive and reviewed rehearsal script before maintenance. Set
`image`, `revision` and `checksum` from the independent record. Stop on failure.

```bash
set -euo pipefail
printf '%s  converter.tar\n' "$checksum" | sha256sum -c -
docker load -i converter.tar
test "$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "$revision"
bash ./rehearse-converter.sh "$image"
```

The rehearsal uses `--pull=never --network none`, no mounts or credentials.
Require passing in-memory conversion and inventory tests (including interrupted
publication, rollback and cleanup) and rejection of an unconfigured CLI check.
These fixtures cannot verify a provider's conflict semantics; complete the
separate disposable provider review in [CONVERSION.md](CONVERSION.md).

## During maintenance

Follow [CONVERSION.md](CONVERSION.md) in order. Substitute `converter` for
`corepack pnpm exec tsx scripts/convert.ts`, keeping mode and arguments intact.
Use a restricted env file containing only `ORIGIN`, `DB_ENCRYPTION_KEY`, and
`SPACE_TYPE` if customized. Set `data` to the absolute bastion directory holding
the original SQLite file and its sidecars; adjust the filename below. Ensure
the container's `node` user has read/write access. Keep the same image ID and
directory across invocations. Real runs require outbound provider access even
for `check`; `SYNC_OFFLINE=yes` means all application writers are stopped.

```bash
converter() {
  docker run --rm --pull=never --platform linux/amd64 \
    --mount "type=bind,src=$data,dst=/data" --env-file "$envfile" \
    -e DB=/data/service.sqlite -e SYNC_OFFLINE=yes -e DEFER_ACCOUNTS \
    "$image" "$@"
}
unset DEFER_ACCOUNTS
converter check > check.inventory 2> check.stderr
```

Pass `DEFER_ACCOUNTS` only for individually reviewed exceptions as described in
the runbook. Preserve exit codes and keep stderr separate from inventory evidence.
