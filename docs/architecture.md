# AT Fire Sync

Each replica serves the website, AT OAuth callback, Firefox account endpoints,
token server and SyncStorage. Nuxt renders the website; Nitro routes serve its
API and the protocol endpoints. Use one process with SQLite or several identical
processes with [shared PostgreSQL](cluster.md). Replicas use the same origin, database,
encryption key and Space type. Admission limits and verified content caches are
per process; authorization and account serialization must work on every replica.

## Website rendering

Page navigation normally loads a new document with its own Content Security Policy.
Signed-in Overview, Bookmarks and Zen Spaces can share one document. When
crossing between Overview and the library, `useWorkspacePage` fetches an
uncached destination model and checks the DID and page binding. A failed
check falls back to document navigation. Only Bookmarks ↔ Zen Spaces share
a single in-memory unlock.

All three routes block native form submissions (`form-action 'none'`).
Keep Zen components and styles statically imported. These routes allow `data:`
only in `img-src` so Zen tabs can display embedded favicons. Render validated
images in `<img>` elements, never as inline markup or remote requests.
`/settings/clients` loads separately and permits same-origin native device
forms (`form-action 'self'`) so rename and disconnect work without JavaScript.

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

Resolve handles through the verified AT identity resolver. For every signed-in
workspace account, the server queries `app.bsky.actor.getProfile` by DID on
`public.api.bsky.app`. Only fetch a same-DID `avatar_thumbnail` JPEG from
`cdn.bsky.app`. Don’t forward browser cookies or referrers, read profile records
from the PDS or put session bindings or secrets in image URLs. Cache the
thumbnail and its public version in the encrypted Store for 15 minutes, or a
miss for one minute. Clear the cache on account deletion.

The browser unlocks Sync data locally. A mounted session owns its decrypted
data and pending work. Lock and sign-out end that session and remove the private
view. The server still checks authorization and revision conditions on every
operation. See [development](development.md#adding-an-interactive-control)
for the page and component conventions.

### Browser trust and library reads

Bookmarks, Zen Spaces, the collection inspector and Devices in your Space
share a saved key. After Firefox setup or a verified unlock, IndexedDB holds the
encrypted recovery key and a non-extractable device key. Scope access to
the origin, DID, browser session, key ID and current link or Space generation.
Reauthentication can preserve
local access only for the same DID while the previous session is valid.
The cookie rotates. Requests still require the current session’s page binding.
The separate 15-minute pairing and recovery capability doesn’t carry over.

With a saved key, Overview can display decrypted device rows
in memory. It does not preload bookmarks or Zen Spaces. Each library view
can reuse its own decoded preview during live verification. Switching views
releases the previous view’s records. Each view verifies access and obtains
its own live revision before editing.
Temporary unlocks use tab memory only and don’t populate the persistent cache.

Only trusted browsers may cache `bookmarks`, `spaces` and `history` in IndexedDB.
Encrypt each record separately and retain Firefox’s encrypted `crypto/keys`
payload for previews. Keep plaintext records and unwrapped Firefox keys in
memory only. Never include credentials or proofs in the cache. Skip migration
of old snapshots; fall back to a live read if the cache is unusable.

Each cached collection is limited to 50,000 records and 16 MiB for the
serialized records and manifest combined. Skip oversized cache writes
without truncating live reads. If a live read finds a missing or empty
collection, invalidate its observed cache version. Invalidation removes
that version’s ciphertext and cache key and leaves a marker so pending
writes from older tabs can’t restore it. It preserves browser trust and
the other collection.

Before showing a cached preview, `/api/bookmarks/session` checks the live
website session, page binding and local link or its absence. This check
doesn’t open the Space. Keep the preview read-only while verifying the live
Space in the background. Without a local link, `/api/bookmarks/space-trust`
checks the existing Space and generation without initializing data or granting
Firefox access. Stale or deleted records can briefly appear even after remote
revocation. Hide the preview on failure or when the 12-second preview window
expires. Cached records may be much older. Live verification
can continue after the deadline and must succeed before edits. Temporary
unlocks and the collection inspector use live reads only. History waits for
live verification before displaying any cached records.

On refresh, if collection timestamps, `crypto`,
`meta` and live counts permit, reuse unchanged records or scan newer records,
including tombstones. Fall back to a full scan on incompatible metadata,
unreadable changes or a count mismatch. Cache failures must not hide a successful
read. Always use the current Space revision for writes.

Lock Sync data hides the current view and removes the saved key and cache
locally. Previously paused records require a passkey or recovery key to
restore access. Changing the trust revision clears cached records. Same-origin
scripts can still use the device key, and remote revocation cannot erase local storage.

The collection inspector validates and encrypts edits in the browser. The
server checks the collection, revision and encrypted envelope and only accepts
a payload replacement for one existing record. The expiry and sort index stay
unchanged. The server cannot validate the decrypted fields.

Passwords uses live reads and keeps decrypted logins in memory. The JSON
inspector stays read-only for passwords. A separate password endpoint accepts
one encrypted replacement under the same revision and envelope checks. The
browser edits the username and password, retaining Firefox’s other fields.

Devices follows the same pattern for `clients`. Renaming replaces only
`name`, preserving pending commands and unknown fields. Devices only displays
`tabs` records joined to live clients by ID. Deleting writes an encrypted
`{ id, deleted: true }` tombstone for the matching tab record, if present,
then for the client. Each collection has its own revision. If the second
write fails, the UI reports that tabs were removed and prompts a reload.
The server sees an
encrypted replacement and cannot enforce which inner field changed. The JSON
inspector remains read-only for `clients`. Server registrations are separate.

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
  third-party suggestions. Connection, pairing, recovery, Bookmarks, Zen Spaces
  and collection inspection pages block form submission. Never cache personalized markup.
- `account/` coordinates browser sign-in, connection, pairing, passkeys,
  settings and reset. `oauth/` owns AT client configuration, grant checks and
  preflight. Firefox client credentials are a separate trust boundary.
- `account/browser-records.ts` checks the page binding, then verifies the
  session, Sync proof and generation under the Sync lock. `account/bookmarks.ts` and
  `account/collections.ts` restrict which collections and operations each
  route permits. Keep device and password writes on their dedicated routes.
- `client/collections/` opens scoped snapshots and keys in the browser.
  Settings previews use the read-only reader. Feature modules own edits,
  pagination and cache policy. History keeps the encrypted key bundle for
  cache validation; the generic reader hides key material and masks passwords.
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

In the repository's `app/` directory, `components/unlock/Collection.vue` connects
History, Devices and Passwords to the unlock panel and workspace shell.
`useUnlockedCollection` clears the view on lock and checks cancellation before
publishing a refreshed view. A failed refresh after a confirmed write must tell
the user the edit succeeded. Bookmarks and Zen share a separate session so
switching between them can preserve temporary access.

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
