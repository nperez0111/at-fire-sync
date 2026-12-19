# Indexed Space release gate

**Closed by default.** This runbook supersedes earlier automatic release and
readiness-switch instructions. A green build stages a candidate only. Neither
merging, tagging, scheduling nor running CI deploys it. No switch authorizes
future releases. Do not start maintenance until the exact candidate has passed
the preparation checks below.

## Prepare before scheduling downtime

1. Protect `main`, stable `vX.Y.Z` tags, the converter branch and workflow
   changes. Freeze the intended release ref through promotion. Configure a
   GitHub `release` environment restricted to main and protected release tags,
   with independent required reviewers, no self-approval or bypass. Reserve
   `CUTOVER_APPROVAL_SHA256` **only** at environment scope; leave it absent.
   Verify these protections before dispatch. Keep old workflows from writing
   release tags or calling deployment hooks.
2. Verify GHCR write, signing and provenance access. For hosted main releases
   provision the environment's `PORTAINER_WEBHOOK_URL` and `PORTAINER_API_KEY`
   secrets, `PORTAINER_DOCKER_API` (trusted HTTPS
   `https://HOST/api/endpoints/ID/docker`) and `COMPOSE_PROJECT` variables.
   Use restricted read access to running containers on the actual serving
   endpoint. Rehearse in isolation: the webhook must redeploy the configured
   digest pin, and Docker must report the pinned `Image`, matching config
   `ImageID`, revision label and health. This verifier assumes **one** `sync`
   container on that Compose endpoint. Stop for another topology; implement
   verification of every serving replica first. Disable floating-tag watchers.
3. Use reviewed, committed server and `ops/convert-indexed-spaces` revisions.
   The latter must include the `inventory-v1` converter and pass its own tests,
   including conversion, rollback, cleanup and reading converted data with
   this server. Install locked dependencies separately. CI compares the whole
   committed `src/space` and `lexicons` trees (SHA-256 of Git tree listings),
   including colocated `*.unit.test.ts` files, and records the exact converter
   commit. Moving tests into `src/space` changes this fingerprint even if the
   storage implementation is unchanged. Reconcile differences upstream;
   never substitute a moving branch during maintenance.
4. Wait for successful **CI** on the exact main or stable tag ref. Feature
   branches and PRs run checks only. CI tests and scans the two native runtime
   images, assembles their saved archives, signs the index and attaches
   provenance. Download `candidate-ATTEMPT/candidate.json` from that run.
   Keep the file outside both checkouts. Record the CI run ID, attempt,
   repository, ref, full SHA, index digest, both platform config IDs, codec
   and converter SHA. Check the signature and provenance against this
   repository's trusted CI identity and commit. Pull `image@digest` onto
   the target **before maintenance** and exercise it against an isolated
   restored fixture without production grants. Rehearse discovery, signing
   keys, indexed Sync and restore. Verify the published lexicons. Confirm
   registry and artifact retention (candidate record requested for 30 days).
   No rebuild or tag lookup during promotion. If the run, artifact, digest
   or ref changes, restart preparation.
5. From a clean server checkout at the recorded SHA, run
   `bash scripts/cutover/codec.sh /absolute/path/to/converter` and match
   **both** fields to the artifact. Use a clean detached converter checkout
   at that SHA. Confirm backup recovery, old runtime digest, available quota,
   metadata availability during downtime and access to deployment verification.
   Keep SQLite for this change; migrate databases separately.
6. Match every target PDS implementation and revision to the
   [provider conflict evidence](provider-conflicts.md). For unknown builds
   rehearse on a disposable account on the same implementation before
   including any owners. Require atomic conflict rejection and exactly one
   winner for competing guard rotations. A successful ordinary Sync is not
   evidence of either. Stop on inconclusive results or unverified providers.

## Freeze, reconcile and convert

Follow `scripts/CONVERSION.md` **at the recorded converter commit**. Keep
private reports outside the repository with restrictive permissions. Never
upload account identifiers, database contents, grants or reports to Actions.

1. Drain writes and outstanding batches. Pause all application traffic and
   writers including resets, linking and deletes; preserve OAuth discovery
   and JWKS. Back up the original SQLite database and verify the backup and
   encryption key. Use a single converter with the original database: even
   checks may rotate OAuth credentials.
2. Require a successful whole-database `check` with zero live batches, resets
   and journals. Reconcile every link and binding. Resolve interrupted work
   separately before taking this baseline. Prefer fresh owner grants. Only
   individually reviewed missing-grant or missing-scope exceptions supported
   by the pinned converter may be deferred. Keep those Spaces blocked.
   Capture successful stdout as `check.inventory`, stderr separately. Before
   writes obtain independent approval of its SHA-256, exact candidate record,
   backup ID, target, freeze time, bindings and explicit exceptions (or none),
   reasons and follow-up owners. Include the provider versions and evidence
   for each, plus the recovery support dates below. Save this private record
   as `decisions` so the fingerprint covers it.
3. Convert a canary, then the reviewed inventory. Repeat checks, back up
   again and verify indexed Sync with the **pinned candidate** on an isolated
   disposable account. Before cleanup, use only the converter's documented
   rollback and verify old-format compatibility before restarting old writers.
   Restoring SQLite alone cannot restore Spaces. **Cleanup is irreversible**:
   after it starts, keep traffic closed and repair forward with the latest
   journal state. Never restart old writers.
4. After cleanup require two successful, unfiltered `ready` runs while frozen.
   Compare stdout byte-for-byte (`cmp ready.inventory repeat.inventory`).
   Require zero batches, journals and resets; every binding must be `current`
   or an exact approved deferral. Even a marker-only owner needs a verified
   indexed head. Review stderr and exit codes. From
   the clean server checkout compute the private evidence fingerprint:

   ```sh
   bash scripts/cutover/evidence.sh /path/to/converter /private/candidate.json \
     /private/check.inventory /private/decisions /private/ready.inventory
   ```

   This hashes the canonical candidate and the three original file hashes in
   order. It checks inventory consistency, not authenticity or process exit
   status. An independent reviewer must verify the originals, recorded
   approvals, exit statuses and canary results and reproduce the fingerprint.
   Stop on drift; never edit a report to get a match.

## Promote once

1. For main, stage the exact `AT_FIRE_SYNC_IMAGE=image@sha256:…` setting
   for the next Portainer redeploy while traffic is closed. Do not start the
   service yet. Dispatch **Promote tested candidate** on the same frozen ref
   with CI run ID, CI attempt, full index digest and evidence fingerprint
   (64 lowercase hex characters). Stable tags publish version aliases only;
   they never deploy. Do not publish stable aliases before hosted readiness.
2. The review job checks the successful CI run and candidate. Independently
   reproduce the approval using `bash /path/to/server/scripts/cutover/approval.sh`
   in the private directory containing `candidate.json`. Export
   `GITHUB_REPOSITORY` (`owner/repo`), `GITHUB_REF` (full ref), `GITHUB_SHA`,
   `CI_RUN`, `CI_ATTEMPT`, `DIGEST`, `INVENTORY` and the **promotion**
   `GITHUB_RUN_ID` and `GITHUB_RUN_ATTEMPT`. Compare with the review log.
   Only after verifying this exact tuple, set the `release` environment
   variable `CUTOVER_APPROVAL_SHA256` to the computed hash and approve the
   waiting job. Clear it immediately afterward, including on failure.
   A different attempt or run requires fresh review; rerun the entire
   promotion workflow, never just the failed job.
3. Promotion copies the approved index to `sha-<commit>` and `main` or
   stable version aliases, checking the resulting digest. Main then calls
   the webhook and checks the actual running container and public `/health`.
   Keep health reachable under maintenance. On failure assume tags or
   deployment may already have changed; inspect actual state before retrying.
   Do not reopen on webhook success or HTTP health alone. Verify routing,
   discovery, JWKS and a real two-client indexed Sync transfer before admitting
   traffic. Archive the release record and deployment evidence privately.

## After cutover

Record the UTC reopening time. Support returning owners for **at least 90 days**
after reopening, including owners whose link was lost. Publish the end date
and contact path before cutover. Give at least 30 days' notice before ending
support. A verified `recover2:` hint lasts 24 hours, not the whole support
window; owners can repeat verification. Track requests and deferred bindings
privately. Never reset a Space or discard a journal to close the list.

- After the first verified production transfer and reconciliation of the
  approved inventory, remove converter CI coupling, codec equality and
  inventory-specific promotion inputs together in a reviewed follow-up.
  Until then every promotion requires the full gate. Keep single builds,
  scans, signed candidate records, digest promotion, protected release review
  and running-image verification.
- Keep the pinned operator revision usable during the support window. Before
  each repair verify its codec against the running server and test recovery
  in isolation. After the window and notice period, retire `recover2:` hint
  issuance, migration UI and the operator checkout only when there are no
  outstanding deferrals, requests, live hints, resets or journals. Extend the
  window if needed. Archive the converter revision and evidence privately.
  Unknown formats must still fail closed.

Offline checks: `bash scripts/cutover/test.sh` exercises approval binding,
inventory drift and runtime mismatches using fixtures only.
