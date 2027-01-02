# AT Fire Sync operations

## Checks and releases

[CI](../.github/workflows/ci.yml) runs on branch and `v*` tag pushes, pull
requests, manual dispatch and Mondays at 04:17 UTC. It runs:

- `pnpm check`, `pnpm test`, the Firefox ESR recovery drill (`pnpm test:desktop`)
  and the Chromium suite (`pnpm test:browser`).
- The recovery drill below, `bash scripts/test-cluster.sh` and offline release checks
  (`bash scripts/test-release.sh`).
- Production image builds and `bash scripts/test-image.sh <image>` on both
  architectures, including read-only runtime and temporary storage checks.

`pnpm audit --audit-level high` checks the lockfile including development
dependencies. Trivy checks the saved runtime image. High and critical findings
block release. Review advisories, update dependencies or base images, then rerun
CI. When updating Trivy, update its archive SHA-256 in `ci.yml` too.

The AT SDK depends on Zod 3. The local patch for GHSA-mrhx-c7xc-m3w5 rejects
oversized arrays before parsing elements and caps unbounded arrays at 4,096.
The audit exception is guarded by `test/integration/operations/zod-patch.test.ts`. Remove both the
patch and exception when upgrading the SDK to a fixed Zod version.

Only pushes to `main` and stable `vX.Y.Z` tags can publish. PRs, other branches,
scheduled runs and manual dispatches only validate. Protect main and workflow
changes, restrict release tags to maintainers and keep the `release` environment
restricted to main and stable tags. Its configured protection rules apply before
publication. Keep registry write access limited to trusted workflows.

After all checks pass, the serialized release job loads the tested, scanned
Linux amd64 and arm64 images from the same run. It verifies architecture and
revision, assembles their digests, signs the index with Cosign and attaches
GitHub provenance. Check the run summary for the commit, index digest and
platform image IDs. CI rechecks the source ref before tagging the signed digest
as `sha-<commit>` and either `main` or the stable aliases (`X.Y.Z`, `X.Y`, `latest`).
Publish stable tags in increasing order; they never trigger hosted deployment.

For hosted releases, configure `PORTAINER_WEBHOOK_URL` to pull the `:main`
tag. CI verifies its registry digest and the current main commit before posting
to the webhook, then requires a successful public `/health` response. No
Portainer API credentials are needed. Health checks HTTP and database access;
verify the running revision and platform image ID separately on the host.

Keep Cloudflare Rocket Loader **off** for `at-fire-sync.nickthesick.com` with
a hostname-only configuration rule. Rewriting the inline Nuxt config can
break CSP nonce checks and leave the page visible but unresponsive. After
`/health` passes, a separate read-only job opens public `/setup` in Chrome
and checks for uncaught startup errors and a visible client-only Copy button.
If it fails, check the rule, browser console and delivered script tags for
Rocket Loader before retrying. Keep CSP strict. CI does not roll back automatically.

If publication or deployment fails, inspect the tags and running service
before retrying. A webhook timeout can follow a successful update. Rerun the
current main push while both runtime artifacts remain available (one day),
or rerun all jobs on that push to rebuild and retest. Never rerun historical
deployment workflows. For a rollback, review a revert through main and verify
storage compatibility before deployment.

Record the approved digest, project name, origin,
`SPACE_TYPE`, proxy configuration and release commit outside the volumes.
To pin a deployment, set `AT_FIRE_SYNC_IMAGE` in `.env` to
`ghcr.io/nperez0111/at-fire-sync@sha256:<digest>`. Keep `ORIGIN` set for all
Compose commands.

## Inspect and reclaim a format-3 Space

Use the deployed revision's source checkout with dependencies installed and
the service's `ORIGIN`, `SPACE_TYPE`, `DB_ENCRYPTION_KEY` and explicit `DB`
or `DATABASE_URL`. Set `SYNC_DID` to one linked account. **Stop the SQLite
service first**: its locks are process-local. PostgreSQL uses the shared
account lock. Schedule a quiet window: both modes hold the lock while reading
the entire profile into memory and checking every index and payload. The
account needs a working provider grant. A check can refresh that grant.

Maintenance requires a link for this account and origin. Resolve pending resets
and [finish any interrupted storage upgrade](self-hosting.md#backups-upgrades-and-sessions)
before inspection or cleanup. `--apply` can delete chunks that an unfinished
upgrade still needs for rollback. Verify backups before applying changes.

```sh
pnpm exec tsx scripts/maintain-space.ts
pnpm exec tsx scripts/maintain-space.ts --apply
pnpm exec tsx scripts/maintain-space.ts
```

The default reports unreachable owned chunks (`orphans`) and expired rows
(`expired`) without writing to the Space. Use it to check a
linked account or when investigating provider quota pressure. `--apply`
rechecks everything and removes those entries. It rotates the publication
guard even for orphan-only work, invalidating pending upload batches, but
preserves Firefox modification times. An empty pass does not publish.
`incomplete: true` means publication succeeded but cleanup stopped early.
After interruption or failure, inspect again and repeat as needed: remaining
garbage is discovered from the Space itself. No reset or recovery key is needed.

## Recovery secrets

Save `DB_ENCRYPTION_KEY` in a separate secret manager **before relying on
backups**. It is exactly 64 hexadecimal digits. A new random
value cannot recover old records. Neither a database backup nor the `age`
identity can replace this secret.

The server generates a random OAuth signing key on first startup and stores
it as a permanent encrypted record in `/data/service.sqlite`. Record the
public `/jwks.json` for comparison at recovery.

Export `DB_ENCRYPTION_KEY` into the environment of every backup, verification,
restore and Compose command. The scripts do not load `.env`. Use your secret
manager or, in an interactive Bash session, enter it without echo:

```bash
set +x
read -rs -p 'DB_ENCRYPTION_KEY: ' DB_ENCRYPTION_KEY
printf '\n'
export DB_ENCRYPTION_KEY
```

Keep the value out of command arguments, shell history, logs and snapshots.
Restrict access to process environments and Docker metadata. Unset the variable
when finished.

## Scheduled Backrest backups

For Backrest, use a dedicated plan per encrypted repository. Include only
the staged `service.sqlite`. A snapshot-start hook should take an online SQLite `.backup`
to a private temporary file, require `PRAGMA integrity_check` to return `ok`,
check the `kv` table, then atomically move the file into place. Abort the
snapshot on hook failure. Never copy a live SQLite file without its WAL.

The hosted service schedules a primary snapshot every eight hours and a daily
copy to a second provider. For a recovery drill, restore one snapshot into
isolated memory-backed storage. With the saved secret exported, run
`node /path/to/checkout/scripts/validate-backup.mjs` from the directory
containing `service.sqlite`. Never point a drill at production volumes. These snapshots
contain server state, **not** the Firefox data stored in users' personal Spaces.

## Encrypted live and offline backups

Use Linux, Bash, GNU tar/coreutils, Node 26, Docker Compose and `age`. Run from
the matching source checkout with the same project name and `ORIGIN` as your
deployment. Generate an identity **on a separate recovery machine**
with `age-keygen -o recovery.key`; store it securely offline. Copy only the
public recipient from `age-keygen -y recovery.key` to the server. Test recovery
before relying on this key.

The archive contains only `service.sqlite`. Use a private encrypted filesystem
or adequately sized tmpfs for `TMPDIR`: staging needs room for multiple copies.
Do not rotate keys, replace the volume or redeploy during backup. Set
`COMPOSE_PROJECT_NAME` explicitly to the **existing** project; the tool expects
`<project>_sync`. Pre-pull `node:26-alpine` before the first run.

```bash
export COMPOSE_PROJECT_NAME=at-fire-sync
export AGE_RECIPIENT='age1...'
archive="/secure/backups/sync-$(date -u +%Y%m%dT%H%M%SZ).age"
bash scripts/backup.sh backup-live "$archive"
```

Leave Sync running for `backup-live`. The helper mounts `/data` read-only
and uses Node's native `node:sqlite` backup API in a read transaction. The
standalone snapshot includes committed WAL data as of the first read, excluding
pending and later writes. Allow space for the database in the helper's `/stage`
tmpfs and for WAL growth while the snapshot is open. Both modes validate the
snapshot with the exported key on the host before publishing the archive.

If SQLite cannot open the live WAL read-only or the live backup fails, check
the error. For an offline retry, use a fresh archive name and stop all writers:

```bash
archive="/secure/backups/sync-offline-$(date -u +%Y%m%dT%H%M%SZ).age"
(
  set -e
  docker compose stop sync
  trap 'docker compose start sync' EXIT
  bash scripts/backup.sh backup "$archive"
)
docker compose ps sync
```

`backup` refuses running volume consumers. After an abrupt shutdown, committed
writes may still be in `service.sqlite-wal`. The tool copies the database and any WAL into private
staging, lets SQLite rebuild the `-shm` index and checkpoints the staged copy
before validating and archiving the standalone database.

Check the backup exit status and `/health` after restart. An unexpected
sidecar (including `-journal`), symlink or nonregular
sidecar, failed checkpoint, validation error or existing destination fails
backup. Investigate recovery on a separate copy; never delete source sidecars
to force a backup. Schedule daily and before upgrades,
alert on failure or stale backups, and keep multiple dated copies off-host with
restricted write access. Preserve provenance: anyone with the public recipient
can encrypt a replacement archive. Server backups exclude PDS records and
users' recovery keys.

## Recovery drill and cutover

On an isolated recovery host, use the matching checkout and a trusted archive.
Retrieve and export `DB_ENCRYPTION_KEY` from the separate secret manager.
`verify` needs no Docker access. It authenticates the ciphertext, checks SQLite
integrity, opens every encrypted value with the application vault and tests
OAuth signing. A wrong database key, empty store or missing permanent signing
key fails validation before restore creates a volume. Compare
the public signing key with the previously recorded `/jwks.json` before cutover.

```bash
export AGE_IDENTITY=/secure/recovery.key
archive=/secure/backups/sync-20261214T000000Z.age
bash scripts/backup.sh verify "$archive"
export COMPOSE_PROJECT_NAME=sync-recovery-20261214
bash scripts/backup.sh restore "$archive"
```

Restore refuses an existing target volume. It creates `<project>_sync` with
permissions for UID 1000. It does not start Sync. If interrupted, inspect the
partial volume and retry with another fresh name. Configure the recovered
service with the same `DB_ENCRYPTION_KEY`. Keep the old project stopped and intact;
never run two writers against the same Space. Review grants and device
revocations since the backup because restoring may undo local revocations.

For actual cutover, restore the original origin and Space configuration,
start the matching release under the recovery project, verify `/health`,
`/.well-known/fxa-client-configuration` and `/jwks.json`, then restore routing
and test a controlled Sync. Before accepting writes, rollback is to stop the
recovery project and restart the original project with its original image and
volume. After new writes, reconcile state first. Avoid `docker compose down -v`.

Run `bash scripts/test-backup.sh` for a synthetic drill. It uses random project
names, disposable volumes, a temporary database key and an `age` identity,
checks wrong keys, missing OAuth signing records, corrupted inputs
and overwrite refusal, checks offline WAL recovery without source changes,
and restores a live snapshot taken with an uncommitted transaction open.

## Monitoring

LogTape writes newline-delimited JSON to stdout. Each line contains a UTC ISO
`timestamp`, `level`, `service` (`at-fire-sync`), `event` and flat event-specific
fields. This is an application schema, not OTLP. Events report HTTP status and duration by service
area, and Space call counts, bytes and duration by operation. Monitor repeated
5xx responses, rising Space latency and `diagnostics_failed` events. A healthy
`/health` response checks the local service, not a user's PDS.

Every minute `sqlite` reports `operations`, `failures`, `total_ms` and `max_ms`
for the interval and the current `db_bytes` and `wal_bytes`. A failed operation,
an operation taking at least 100 ms or a WAL file of at least 64 MiB raises
the level to `warning`. WAL size includes reusable space: investigate sustained
growth rather than treating it as a count of pending writes. Check disk space,
permissions and database health on `sqlite_maintenance_failed`. These are log
events; notifications require a separate collector and alert rule.

To also send logs through LogTape's OpenTelemetry sink, set
`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` to the full OTLP/HTTP protobuf logs URL
(e.g. `https://HOST/api/ORG/v1/logs` for OpenObserve). This replaces the
old `OPENOBSERVE_URL` JSON exporter. Use HTTPS outside a private network.
Set `OTEL_STREAM` for OpenObserve's `stream-name` header and `OTEL_AUTH_FILE`
to a read-only file containing `username:token` for a dedicated ingestion
account, readable by UID 1000. Keep secrets out of the URL and repository.
Check for `service_name = 'at-fire-sync'` and `event = 'sqlite'` after a minute.
The sink exports logs only; `operations` and timings are numeric log fields.
The best-effort queue holds 500 events, flushing at 100 events or five seconds.
Failed batches emit `export_failed` locally and are not requeued.

## Request timings

For Sync, `auth` includes saving the replay nonce, `queue` measures the per-account lock wait, `restore` prepares the provider session, `snapshot` measures wall time to open the current snapshot including parallel reads, `publish` sums remote write times including cleanup, and `diagnostics` includes the dashboard and device activity commit. The `space` log event includes these fields with an `_ms` suffix. Its duration excludes authentication and queue time. Unreached or incomplete stages can report zero.

To investigate a slow `restore_ms`, compare `restore_lock_ms` (total time
waiting for OAuth locks) with `restore_fetch_max_ms` (longest outbound OAuth
fetch until response headers or rejection). `restore_fetches` counts fetches
started during restore. `restore_fetch_pending` counts those still in flight
when restore ended, which is also when timing stops. `restore_fetch_timeout`
flags a fetch rejection with a timeout error or timeout abort reason.
`restore_fetch_dns_timeout` identifies the subset with the resolver's `ETIMEOUT`
code. A lookup can fail while another succeeds, so check the restore outcome
before attributing a failure to DNS. A pending fetch may time out later.
These timings can overlap.

`restore_fetch_rejected` counts fetches that rejected before returning a
response, including blocked redirects. `restore_fetch_non_2xx` counts responses
outside the 200–299 range. Both counters stop when restore ends. An OAuth nonce
challenge can produce a non-2xx response followed by a successful retry. If
all fetches returned 2xx headers, restore can still fail while reading a body
or validating the response.

For slow snapshots, compare `snapshot_policy_ms`, `snapshot_generation_ms`
and `snapshot_head_ms` with `snapshot_ms`. These measure the opening reads
of the personal Space policy, generation marker and current head. Timings
include expected missing records and omit failed calls. The reads
can overlap, so compare the longest read with the total instead of adding
them. Check `chunk_gets` for additional work. A later head read to verify
a write is measured separately.

On a `space` event with `failure_stage=snapshot`, `collection_busy=true`
means the process already had three collection operations in progress.
The service returned 503 before loading the collection and asked Firefox
to back off for 10 seconds. Three completed opening reads alone cannot
identify this case because snapshot validation can fail at the same point.

For slow publishes, `publish_calls` counts attempted `applyWrites` calls,
including staging and cleanup. `publish_creates`, `publish_updates` and
`publish_deletes` count the operations in those calls, even if a call fails.
`written_bytes` measures serialized request bodies, including envelopes and
encoded chunks. Compare requests with similar operation counts and sizes.

`cleanup_calls` counts attempted cleanup batches, including best-effort deletes
after a staging failure. For example, two publish calls and one cleanup call
can mean a failed upload followed by a delete. `cleanup_incomplete` indicates
that cleanup stopped early. Check the original request status separately:
cleanup can fail after either a successful commit or a failed upload.

`publish_headers_ms` sums time until the OAuth client returns each response,
including serialization, authentication, upload and provider processing.
A failure before headers counts entirely toward this interval. `publish_body_ms`
covers subsequent response handling, including reading and decoding the body.
The two intervals add up to `publish_ms` within rounding.

For requests that attempt writes, compare `publish_calls` with `publish_fetches`.
The latter counts fetches started by the OAuth client during `applyWrites`,
including authentication work. Extra fetches can reflect a nonce challenge
or token refresh. `publish_fetch_non_2xx` counts responses outside 200–299;
`publish_fetch_rejected` counts fetches that threw. `publish_fetch_max_ms`
measures the longest individual fetch to headers or rejection, capped at the
end of its call. `publish_fetch_pending` counts fetches still open at those
cutoffs. These counters exclude separate head verification reads.

If the final write throws, `verify_ms` measures total time checking the head
separately from `publish_ms`. `verify_attempts` is normally 1. A value of 2
means both the write and the first head read hit transport timeouts. In that
case the service allows up to two more seconds for one fresh head read while
holding the account lock. It never repeats the write.

`verify_outcome` is `recovered` for an exact match,
`missing` for an absent head, `mismatch` for a different head or `failed` if the
read failed. Only an exact match confirms success. These fields are absent
when no check ran. `commit_ms` (part of `publish_ms`), `commit_failure`,
`commit_network` and `commit_status` describe the original remote failure
when available, even after recovery. `verify_failure`, `verify_network` and
`verify_status` describe the final read if it failed. The usual `remote_*`
fields still describe the error that escaped the request.

For a parsed HTTP 400 response to `applyWrites`, `remote_write_error` groups
the provider error by code. `commit_write_error` preserves that category for
the final write even after recovery. A missing record could be a guard or
another record in the batch. The code alone cannot establish a stale write.

On `mismatch`, `verify_revision` compares the observed version and prefix
with the previous and attempted revisions. `same_previous` and `same_attempt`
mean both fields match the respective revision. `other_attempt_version` means
the attempted version has a different prefix. `later` means a higher version
than attempted. Other cases fall under `other`. Even `same_attempt` leaves
the full head unverified. Never replay a write based on these fields.

Inspect `Server-Timing` on API and protocol responses. The shared handler reports
milliseconds from entry to response creation (`total`), split into initialization
(`init`), session checks (`session`), request body (`body`) and route work
(`handler`). On failure, `error` measures creating the error response.

Nested metrics overlap. For browser sessions, `restore` measures time waiting
for the OAuth check. Signed-in `/api/settings` and `/api/settings/clients`
responses include `dashboard`, split into loading data (`data`) and creating
the JSON response (`render`). Nuxt fetches this data internally and does not
forward these timings to the HTML page. The `request` log records rounded
`duration_ms` for the handler. Neither measurement includes page rendering.
For SyncStorage, `space` sums Space call durations, including concurrent calls.

For account 2xx responses with rounded `duration_ms` of at least 500, group
`request` events by `route_group` and compare the four rounded phase times:
`account_init_ms` (setup and admission), `account_session_ms` (browser session
checks and renewal), `account_body_ms` (binding checks and request body), and
`account_handler_ms` (endpoint execution and response preparation). The
`bookmarks` group covers the browser library API. Faster successes omit these
fields, so use all account requests for overall latency percentiles.

For account HTTP 401 responses, group `request` events by `route_group` to
see which endpoints account for a spike. The fixed labels omit paths and
identifiers. A count measures rejected requests; one client can retry many
times. The label alone cannot explain why authentication failed.

For device 401s, compare `device_operation` and `rejection_stage`.
`credential` covers missing or unsupported credentials. `grant_lookup` means
the expected grant or key was unavailable; expired, revoked and unknown
credentials can look alike. `grant_validation` covers session and link checks,
and `scheme` indicates a conflict with the pinned authentication scheme.
`hawk_validation` groups header, timestamp, signature and payload checks.
`hawk_replay` means the nonce claim failed. Other device 401s use `other`.

For OAuth token 401s, `grant_type` identifies a recognized request
(`refresh_token`, `fxa-credentials`, `authorization_code`) or `unknown`.
Desktop session checks can fail before grant validation, so the label describes
what was requested. A `grant_lookup` rejection can indicate a missing mobile
refresh grant or desktop session. `code_lookup` and `code_validation` identify
failures during authorization code exchange. Timing alone cannot establish
whether device and token rejections came from the same client.
