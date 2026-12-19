# AT Fire Sync

Each replica serves the website, AT OAuth callback, Firefox account endpoints,
token server and SyncStorage. Nuxt renders the website; Nitro routes serve its
API and the protocol endpoints. Use one process with SQLite or several identical
processes with [shared PostgreSQL](cluster.md). Replicas use the same origin, database,
encryption key and Space type. Admission limits and verified content caches are
per process; authorization and account serialization must work on every replica.

## Website rendering

Each page navigation loads a new document with its own Content Security Policy.
`src/middleware/pages.ts` filters page queries before Nuxt serializes the URL.
It leaves signed protocol targets untouched. For pages that need account data,
it dispatches a local `/api/` request through `src/http/page-data.ts`.
The request carries the trusted client address in server context and forwards
only the picker cookie for sign-in or the session cookie for other pages.
Middleware handles redirects before rendering. `usePageData` reads the matching
model from request context and reuses it during hydration, so one-time notices
and setup hints are consumed only once. Only the successful model goes into
page data. Keep API headers and error bodies out of the payload.

Personalized HTML and hydration data belong to one request. Serve them with
`Cache-Control: no-store`, including on redirects and errors. Never share a
page model across sessions. Keep recovery keys, unwrapped passkey
material and decrypted records out of HTML, Nuxt payloads and shared stores.

The browser unlocks Sync data locally. A mounted session owns its decrypted
data and pending work. Locking ends that session and removes the private
view. The server still checks authorization and revision conditions on every
operation. See [development](development.md#adding-an-interactive-control)
for the page and component conventions.

## Storage decision: keep format 3

Store immutable pages and their indexes together in the owner's AT Space.
Keep SQL for service state and coordination. Do not add a persistent SQL item
index, a second layout for small accounts or a record per Firefox item.

The same layout supports [selective reads](load.md) and [recovery on an empty
installation](portability.md) without rebuilding a local index. A SQL projection
would need reconciliation after interrupted writes, and individual records
would still need atomic publication for batches exceeding provider limits.
Accept the extra traffic for scattered reads, full restores and small edits.

Reconsider only if a 30-day production window shows either:

- Scattered reads and restores account for more than half of PDS bytes and
  consistently miss the agreed latency objective for those operations.
- Page amplification causes provider quota failures on more than 1% of
  ordinary incremental syncs.

These are decision criteria, not observed failures. Tune the implementation
within format 3 otherwise. [Cutover readiness](cutover.md) is a separate decision.

## Where changes belong

`nuxt.config.ts` sets the server directory to `src/`. Paths below are relative
to that directory.

- `app/service.ts` creates the shared runtime for the route handlers.
- `routes/` selects a workflow or small protocol response. `http/handler.ts`
  applies body limits, error mapping, security headers and timing. Account
  routes opt into `browser: 'renew'` to await a session check. Public guides
  use `middleware/pages.ts` for background checks.
- `plugins/security.ts` applies `http/security.ts` policies. Restrict script
  and style nonces to trusted head and bootstrap tags. Only `/signin` allows
  third-party suggestions. Connection, pairing, recovery and bookmark pages
  block form submission. Never cache personalized markup.
- `account/` coordinates browser sign-in, connection, pairing, passkeys,
  settings and reset. `oauth/` owns AT client configuration, grant checks and
  preflight. Firefox client credentials are a separate trust boundary.
- `firefox/auth.ts` distinguishes session, device and scoped access callers.
  `grants.ts` owns grant keys and binding, `registry.ts` tracks devices and
  revokes individual grants, and `tokens.ts` issues and validates Sync credentials.
- `sync/endpoint.ts` verifies the original signed target before opening a Space.
  `resource.ts` selects the record and applies preconditions, `operations.ts`
  handles reads and mutations, and `execute.ts` measures remote work. Diagnostic
  updates are best effort and must never fail a confirmed write.
- `space/` owns remote transport, personal policy, generation, passkey envelopes,
  snapshot validation, publication and reset inventory. It has no HTTP request,
  Firefox credential or UI dependencies. `core/store.ts` provides encrypted
  row access, transactions and locks for both databases. Kysely builds typed
  queries against one `kv` schema. `core/persistence.ts` owns SQLite statement
  binding and file serialization, PostgreSQL pools and session advisory locks.

## Trust boundaries

| Caller                          | Authority                               | Lifetime and invalidation                                                                                                     |
| ------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Browser                         | `__Host-session` → `browser:`           | Renewable on account visits; provider grant removal invalidates sessions. `unlock:` is a separate short-lived capability.     |
| Desktop                         | `session:`                              | First authenticated use pins Hawk or typed bearer. Removing the session invalidates dependent access and storage credentials. |
| Native Firefox                  | `mobile-refresh:` and `mobile-session:` | Android and iOS use the same grant model. Each grant belongs to one client ID.                                                |
| Profile and Sync token exchange | `access:` or `mobile-access:`           | Check scope, live parent and link binding; Sync additionally checks the key ID.                                               |
| SyncStorage                     | Signed target and `hawk-grant:`         | Resolve the live parent again inside the account lock. Configuration discovery is public.                                     |

Authorization codes are single use. The browser generates the recovery key and
encrypts key material for Firefox. The server checks proof and generation; it
must never log credentials, recovery material, or Sync payloads.

## Persistence and failure ordering

Local keys are part of the backup format: the vault authenticates the exact key
as associated data. Device indexes support discovery, not authorization. Reset
must also invalidate unindexed grants. Await all database operations and keep
transactions separate from remote work. A session lock can span a Space request;
a transaction should only cover local state transitions.

The personal Space is authoritative for the generation and snapshot. Only
connection may initialize an empty generation. A missing head with a first
revision guard is corruption. The public lexicon accepts positive format numbers
so publishing a new version does not invalidate records in existing Spaces.
The application only reads format 3; it never treats a different version as
an empty Space. Small indexes fit inside the head. As a collection grows,
its indexes split into immutable nodes. Exact record IDs point to logical
`(modified, id)` positions, so moving a page does not invalidate the IDs of
its neighbors. A separate expiration index keeps live totals accurate without
reading each record. The per-record size limit applies to a single node or
page, not the combined profile.

Stage changed chunks before atomically consuming the previous head's random
guard and publishing its replacement with a new guard. Readers check policy,
generation and the head on every request. Cached immutable chunks only
accelerate a read once those checks pass. An uncertain publication must be
reconciled before retiring any prior content.

Sync, link changes, reset and device revocation share one lock per DID. Take
that lock before starting a short account transaction. On PostgreSQL the
transaction releases its own advisory lock at commit or rollback. Reset verifies
fresh consent and the inventory revision, persists the local fence and revokes
credentials before deletion, deletes the generation last, and clears the fence
only after verifying the collection is empty. See [operations](operations.md)
for backup and cutover.
