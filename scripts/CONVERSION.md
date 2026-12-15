# One-time Space conversion (operator branch only)

For an amd64 bastion, [build, transfer and rehearse the one-shot container](CONTAINER.md) before the freeze.

Do not merge this branch into the server. Use this checkout with its locked dependencies and the original SQLite database, `DB_ENCRYPTION_KEY`, `ORIGIN` and `SPACE_TYPE` (if customized). `DB` must be an absolute path. Leave `DATABASE_URL` unset. Keep the existing OAuth metadata and signing key available at their HTTPS URLs while pausing application requests. Use one process and keep every other writer offline, including for the dry run: OAuth refresh can rotate credentials in SQLite. Never run this against a database copy with live credentials.

An owner who never wrote Sync data can have a generation marker but no head. Use the linked procedure below or `recover` for a verified unlinked owner. `check` reports `ready` only if the marker matches and the complete inventory contains nothing else except an optional valid passkey backup for this exact origin. Any other remnant blocks initialization. `apply` stages a single-use ticket, then consumes it while atomically creating the empty format-3 head, sentinel and guard. Before cleanup, `rollback` consumes the pending ticket or removes only the exact published trio, preserving the marker and backup. Retry interrupted rollback with `rollback`. A missing head never passes final readiness.

1. Verify a fresh SQLite backup, preserve the encryption key and pin the old image by digest. Stop new writes and let clients finish outstanding batches before taking traffic offline. Run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts check` without deferrals. This makes no Space writes. Every command (including targeted and `recover`) counts **all live `batch:` rows** before visiting Spaces. Require `live-batches 0`; otherwise stop, reconcile unfinished Sync on the original service and repeat the freeze and inventory. Never delete or force-expire batches. Reconcile linked accounts, pending resets and unmatched journals. Resolve blockers or review individual grant exceptions below before proceeding. A 413 means the profile or temporary inventory exceeds a limit. The report estimates temporary base64 content, write batches and manifest headroom, not provider disk quota.
2. Verify the published snapshot lexicon accepts format 3. Run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts apply ACCOUNT` for one ready account, then omit `ACCOUNT` for the rest. The journal lives in the encrypted store. Interrupted? Retry the same command with the same database. Keep the original application stopped.
3. Repeat `check`. Expect `verified` or `current` for every non-deferred account. Retry `apply` for `pending` or `pending-verification`. Check the exit status too. Take another database backup. Run an isolated indexed Sync canary on a disposable account. If unsuccessful, run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts rollback` and verify the original format 2 or marker-only state with `check` before restarting the old server. Format 2 rollback advances the guard, refuses a changed head, and removes only its own uploads after verifying the restored snapshot. Restoring SQLite alone cannot roll back Spaces.
4. With traffic **still paused**, run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts cleanup`. This permanently retires the old chunks for verified conversions only. Retry interruptions with the latest database. Do not attempt rollback after cleanup begins.
5. Run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts ready` twice across the entire database. Require exit zero, byte-identical reports, zero batches, resets and journals, and verified cutover evidence below. Keep traffic paused through the pinned candidate promotion and real two-client verification in the [server runbook](../docs/cutover.md). Follow its provider checks, support window and retirement milestones. No repository readiness switch authorizes deployment.

Use individual account IDs only for rehearsal or repairs, never for final readiness. A blocked account exits nonzero. Never log the database, tokens, manifests or raw provider errors. No recovery keys, new scopes or consent flow are used. The pinned format-two codec is from `3b8e850:src/space/manifest.ts` with imports relocated.

## Provider rehearsal (separate disposable deployment only)

Before scheduling the freeze, follow [the conflict review](../docs/provider-conflicts.md). For unknown builds, use an isolated SQLite installation and a disposable DID with a pre-existing, empty personal Space on the same provider. Sign in through AT OAuth but do not finish Firefox linking. Stop the isolated app, keeping its OAuth metadata available. Use its own `DB`, `ORIGIN` and `DB_ENCRYPTION_KEY`, never the migration database:

```sh
SYNC_OFFLINE=yes DISPOSABLE_DID=did:plc:... corepack pnpm exec tsx scripts/check-provider.ts
```

This writes random probe records, checks missing deletes, missing updates and duplicate creates for atomic rollback, races two guard rotations, retries a stale rotation and verifies cleanup. Failure can leave probe records in the disposable Space. Stop on any failure. A passing run cannot establish cross-instance serialization: separately confirm the backend's isolation or single-writer routing for that DID.

## Reviewed grant exceptions

Prefer fresh owner OAuth. If unavailable, record the reviewer, exact 16-character account hash, binding, reason and follow-up owner for each exception. Only `missing-grant` (no live stored grant) or `missing-scope` (restored session fails the local required-scope check) qualifies. Never infer revocation from SDK messages, generic authorization/401/403, timeouts, quota or other unknown failures. Stop and investigate those. A reset, unmatched journal, journal on the proposed exception or live batch blocks the exception. Never reset, unlink or discard a journal to qualify.

For **each full** `check`, `apply`, `rollback`, `cleanup` and `ready` command, prefix `DEFER_ACCOUNTS=HASH1,HASH2` with exactly the approved hashes, comma-separated without spaces; omit the variable entirely for none. Start with a successful reviewed `check`. The list is not persisted. Unknown, duplicate or now-usable entries fail. Reconcile every `deferred` line and binding against the review on every run. Deferred Spaces are untouched and **unverified**; keep their Sync blocked until repaired. Approval covers only the reviewed exceptions, not future failures.

### Cutover evidence

Capture stdout directly in a restricted directory, with stderr separate. For example, with `SYNC_OFFLINE=yes` exported and the reviewed list supplied per command if needed:

```sh
umask 077
corepack pnpm exec tsx scripts/convert.ts check > check.inventory || exit 1
sha256sum check.inventory
```

`inventory-v1` identifies the mode, selection, hash of origin and OAuth scope (including Space type), link/journal/reset totals. Each selected hash has a binding to DID, generation and key ID, journal flag and outcome; staging metrics are JSON. Require `all`, one outcome per link, no unexplained differences, and exit zero. `check` can report work still needed. After cleanup capture `ready` likewise as `ready.inventory`; only `current` and the exact approved exceptions may remain.

Record SHA-256 of both original files in the cutover manifest alongside the immutable candidate image digest, operator revision, backup identifier and reviewed exception record. Bind approval to the SHA-256 of that manifest through the independent release record. Before promotion verify the manifest against that approved digest, rehash the evidence and match the actual candidate digest. Repeat full `ready` while still frozen into a separate file and require exit zero and `cmp ready.inventory repeat.inventory` success. Stop and obtain fresh review on drift. These reports attest inventory outcomes, not Space content hashes; the CLI does not authenticate release approvals.

### Returning linked owner

After fresh OAuth for an existing link, pause writers and follow the same backup and batch precautions. **Unset `DEFER_ACCOUNTS`**. Run `check ACCOUNT`, `apply ACCOUNT`, `check ACCOUNT`, then after verification and backup `cleanup ACCOUNT` and `check ACCOUNT` using the command above and the reviewed account hash. Expect `ready` → `verified` → `current` for format 2 or marker-only accounts; already `current` needs no conversion. Retry interrupted work as above. Targeting ignores unrelated missing grants but still reconciles journals and resets. Other deferred owners need not sign in. Remove the repaired hash from future reviews; a targeted check never authorizes promotion. Use `recover` only for an unlinked owner, also with `DEFER_ACCOUNTS` unset.

## Retained format 2 after database loss or app account deletion

Use this separate procedure only at the owner's request, for one **unlinked** DID. Use the **current** app's SQLite database, encryption key, signing key, origin and Space type. The original database is unnecessary. The app must support recording the verified `recover2:` hint; this operator checkout is not the server.

1. Have the owner sign in afresh with AT and use their existing recovery key **in the app**. When `/finish` verifies the generation but reports unsupported format 2, the app retains a 24-hour hint. Ask only for the public DID. Never request the key, proof, cookies or grant, put them in commands or logs, or create a link manually. Do not select reset.
2. Pause all writers and app traffic, including other instances using this Space. Keep OAuth discovery available. Follow the backup, environment, single-process and lexicon precautions above. Substitute the owner's public DID for `DID` (not the abbreviated account hash):

   ```sh
    SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts recover check DID
    SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts recover apply DID
    SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts recover ready DID
   ```

3. Expect `ready` before starting and `verified` after publication. Check exit codes. A dry run neither writes the Space nor extends the hint. If it expires before staging, repeat owner verification. Before the first write, `apply` atomically consumes the hint and saves its binding in the permanent encrypted journal. Retry `recover apply DID` for interruptions, `pending` or `pending-verification` with the same database even after 24 hours. Every retry still requires a valid scoped grant and matching personal Space generation. If the grant is revoked, pause conversion and arrange fresh sign-in before retrying; keep Sync and setup completion paused. Stop on a conflicting hint, link, reset or generation. Never edit or discard the journal. Ordinary inventory reports unfinished recovery journals as unmatched and cannot resume them.
4. `recover ready DID` requires a verified journal for this owner only; it is not fleet readiness. While still offline, back up the database. To revert before cleanup, run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts recover rollback DID` and expect `rolled-back`. A new attempt requires fresh proof. Otherwise, after verification run `SYNC_OFFLINE=yes corepack pnpm exec tsx scripts/convert.ts recover cleanup DID` and expect `cleaned`. This retires only superseded chunks; retry interrupted cleanup with the same command. Both terminal operations remove the journal. Do not roll back once cleanup starts.
5. After cleanup, resume the format-3 app and have the owner complete normal recovery with the same key. Only the app establishes a link. The operator path never scans unlinked grants or creates a Firefox session.
