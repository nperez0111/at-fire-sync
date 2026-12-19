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

## Development and previews

- **Always prefer the Nuxt dev server (`pnpm dev`). Load the `dev-server-access`
  skill whenever starting or accessing it.** Reuse an existing preview when
  possible. Use OpenCode Browse for exploratory QA when connected.
- Default to loopback, `DB=:memory:` and a test HTTPS `ORIGIN`. Ensure
  `DATABASE_URL` is unset; it overrides `DB`. Keep fixtures off personal Spaces.
- In Paseo, binding `0.0.0.0` exposes the server publicly without authentication.
  Only expose it with user authorization. Honor existing approval for that
  preview. Follow [development](docs/development.md) for HTTPS and OAuth.
- Skip routine Docker rebuilds. Reserve image builds for release or packaging
  verification and native Firefox ESR integration.

## Where to make changes

- **Website:** Put Nuxt pages in `app/pages/`, layouts in `app/layouts/`, Vue
  components in `app/components/` and reusable state in `app/composables/`.
  Register pages that need account data in `src/middleware/pages.ts` and
  read the model with `usePageData`. Keep browser cryptography
  and Firefox WebChannel in `src/client/` and shared contracts in `shared/`.
  Edit `app/assets/css/base.css` for global styles and `src/ui/social.mjs`
  for generated previews.
- **HTTP:** `nuxt.config.ts` sets `serverDir` to `src`. Nitro handlers live
  under `src/routes/`, including `src/routes/api/` for the website. Keep
  them thin. Use `handler` or `storageHandler` from `src/http/handler.ts` for
  shared request policies. `src/app/service.ts` wires up dependencies.
  Review `src/http/security.ts` for page-specific Content Security Policy.
- **Identity:** `src/oauth/` handles AT grants. `src/account/` owns browser
  sign-in, pairing, recovery and settings. `src/firefox/` owns Firefox grants,
  devices, commands and token exchange. A browser session isn't a Sync grant.
- **Sync:** Start at `src/sync/endpoint.ts` for authentication, `resource.ts`
  for request selection and conditions, and `operations.ts` for data changes.
  Keep PDS transport, indexing and publication in `src/space/`.
- **Persistence:** Use the async Store in `src/core/store.ts`, typed keys in
  `src/core/keys.ts` and Kysely adapters in `src/core/persistence.ts`. SQLite
  is the single-process default; replicas share [PostgreSQL](docs/cluster.md).

## Invariants to preserve

1. Keep recovery keys and unwrapped passkey material in the browser. Treat
   Firefox payloads as opaque. Never log tokens, cookies, keys, signed URLs,
   request bodies or Sync records. Keep personalized SSR data request-scoped
   and uncached. Keep secrets and decrypted records out of hydration payloads.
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
Test observable outcomes: what the user sees, what a client receives, or what
survives a restart. Avoid assertions about source text or private call order.
Colocate `*.unit.test.ts` in `app/`, `shared/` and `src/`. Use `packages/client/test/`
for client package unit tests. Run `app/**/*.browser.test.ts` separately
with `pnpm test:browser` (Vitest Browser Mode in Chromium). Put cross-module tests
in `test/integration/<domain>/` and reusable fixtures in `test/support/`.
See [test layout](docs/development.md#choosing-a-test) for the other suites.
Choose additional checks by what could break:

| Change                                                    | Check                                                                                                                                                                             |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in, WebChannel, recovery, pairing or end-to-end Sync | `pnpm test:desktop` runs real Firefox ESR in Docker against an offline Space fixture. Mobile bridge tests are simulations; report hardware checks separately.                     |
| SyncStorage protocol or HTTP semantics                    | `uv run test/e2e/mozilla/run_syncstorage.py -q -rs` runs the pinned upstream suite. Explain new skips or expected failures.                                                       |
| SQL, locking, revocation or replica behavior              | `bash scripts/test-cluster.sh` exercises separate workers sharing PostgreSQL.                                                                                                     |
| Indexes, reads or publication                             | `pnpm exec tsx test/performance/benchmark.ts` and the scenarios in [load testing](docs/load.md). Compare calls and bytes as well as time.                                         |
| SSR, assets, routes or packaging                          | `pnpm build` then `node test/e2e/runtime/built-server.mjs`. For the shipped runtime, `docker build -t at-fire-sync:local .` then `bash scripts/test-image.sh at-fire-sync:local`. |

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
