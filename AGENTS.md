# Working on AT Fire Sync

AT Fire Sync lets stock Firefox sync through an AT Protocol account. One service
implements the website, AT OAuth, Firefox account endpoints, token exchange and
SyncStorage 1.5. **The user's personal AT Space is the source of truth for Sync
data.** SQL holds service state and coordinates requests.

## Before editing

- Check `git status -sb` and the current branch. Other agents may be working in
  the same checkout. Preserve unrelated changes, including untracked files.
  Use a separate worktree from `origin/main` for independent work if needed.
- Read [development](docs/development.md) for setup and
  [architecture](docs/architecture.md) for ownership and failure ordering.
  [The user guide](docs/guide.md) describes the flows people actually follow.
- Use Node.js 26 and the pnpm version pinned in `package.json`.
  Run `pnpm install --frozen-lockfile` in a fresh checkout. Use `corepack pnpm`
  if pnpm isn't on PATH. Keep `pnpm-lock.yaml` as the only package lock.
- For disposable local runs use `DB=:memory:`, a test HTTPS `ORIGIN` and
  loopback binding. A publicly reachable OAuth callback requires a real HTTPS
  origin. Never point a local fixture at a user's Space by default.

## Where to make changes

- **HTTP:** Nitro discovers method-specific files under `src/routes/`. Keep
  them thin. Use `handler` or `storageHandler` from `src/http/handler.ts` for
  shared request policies. `src/app/service.ts` wires up dependencies.
- **Identity:** `src/oauth/` handles AT grants. `src/account/` owns browser
  sign-in, pairing, recovery and settings. `src/firefox/` owns Firefox grants,
  devices, commands and token exchange. A browser session isn't a Sync grant.
- **Sync:** Start at `src/sync/endpoint.ts` for authentication, `resource.ts`
  for request selection and conditions, and `operations.ts` for data changes.
  Keep PDS transport, indexing and publication in `src/space/`.
- **Persistence:** Use the async Store in `src/core/store.ts`, typed keys in
  `src/core/keys.ts` and Kysely adapters in `src/core/persistence.ts`. SQLite
  is the single-process default; replicas share [PostgreSQL](docs/cluster.md).
- **UI:** Hono JSX pages live in `src/ui/`; browser code and Firefox WebChannel
  handling live in `src/client/`. Edit `src/ui/site.css`, not generated
  `public/site.css`. Edit `src/ui/social.mjs` for generated previews. Check
  `vite.config.ts` when adding browser entry points or changing asset URLs.

## Invariants to preserve

1. Keep recovery keys and unwrapped passkey material in the browser. Treat
   Firefox payloads as opaque. Never log tokens, cookies, keys, signed URLs,
   request bodies or Sync records. Keep personalized pages out of public caches.
2. Verify Hawk against the original signed target. Recheck the live parent
   grant under the DID lock. Device indexes are for discovery, not authorization.
   Keep remote work outside SQL transactions. Await all Store operations.
3. Check personal Space policy, generation and head before using cached chunks.
   Only connection initializes a new generation. A missing or unsupported
   snapshot must never silently become an empty account.
4. Format 3 stores immutable pages and indexes in the Space. Stage changes,
   then atomically replace the head and rotate its guard. Acknowledge a final
   write only after publication is confirmed. Reconcile ambiguous outcomes
   before deleting anything. Diagnostics must not turn a committed write into
   a failure. See [provider conflicts](docs/provider-conflicts.md).
5. Keep metadata reads independent of collection size. Bound request memory
   rather than imposing a total profile quota. Some Firefox clients do not
   follow pagination: never silently truncate a restore. Large responses spill
   to SQLite; read-only containers need writable `TMPDIR` and `SQLITE_TMPDIR`
   (see `compose.yaml`). Small health checks won't catch a broken spool.

## Verification

Run `pnpm check` and `pnpm test` for code changes. Format only touched files
with `pnpm exec vp fmt <paths>`. Add a regression test for behavior changes.
Choose additional checks by what could break:

| Change                                                    | Check                                                                                                                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in, WebChannel, recovery, pairing or end-to-end Sync | `pnpm test:desktop` runs real Firefox ESR in Docker against an offline Space fixture. Mobile bridge tests are simulations; report hardware checks separately.                                     |
| SyncStorage protocol or HTTP semantics                    | `uv run test/mozilla.py -q -rs` runs the pinned upstream suite. Explain new skips or expected failures.                                                                                           |
| SQL, locking, revocation or replica behavior              | `bash scripts/test-cluster.sh` exercises separate workers sharing PostgreSQL.                                                                                                                     |
| Indexes, reads or publication                             | `pnpm exec tsx test/benchmark.ts` and the scenarios in [load testing](docs/load.md). Compare calls and bytes as well as time.                                                                     |
| SSR, assets, routes or packaging                          | `pnpm build`. For the shipped runtime, `docker build -t at-fire-sync:local .` then `bash scripts/test-image.sh at-fire-sync:local`. Handler tests alone don't exercise Nitro's built route table. |

## Delivery and operations

- Keep commits scoped and signed (`git commit -S`). Use a feature branch and
  PR for protected `main`. Check the current workflows before publishing:
  moving an image tag or invoking a webhook can change production.
- Treat live writes, account resets, lexicon publication and migrations as
  separate operations requiring explicit authorization. Use a disposable
  account for provider tests. Keep private fixtures and backups outside Git.
- Read [operations](docs/operations.md), [portability](docs/portability.md)
  and [cutover](docs/cutover.md) before changing stored formats. A SQL backup
  does **not** roll back a Space. Verify recovery with an empty installation
  and the existing key. Don't add a permanent legacy reader for a one-time
  conversion.
