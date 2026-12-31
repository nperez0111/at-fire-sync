# @at-fire-sync/client

Browser ESM SDK for AT Fire Sync. From the repository root, follow the
[development setup](../../docs/development.md) to install dependencies,
then run `pnpm --dir packages/client build`. Run `pnpm test packages/client/test test/integration/client`
for the SDK unit and integration tests. The package includes TypeScript declarations and
uses Valibot for runtime validation. Use a secure browser context with Web Crypto.

### Connect

The host app supplies a short-lived token from a trusted AT Fire Sync token
server and the full recovery key. Authentication and token renewal belong to
the app. Use the same origin as the Sync server or supply an authorized
transport. This connection accesses the personal Space **through AT Fire Sync**.

```ts
import {
  createClient,
  createTokenStorage,
  deriveKeyId,
  importRecoveryKey,
  unlock,
} from '@at-fire-sync/client'
import type { Client, Storage, SyncToken } from '@at-fire-sync/client'

async function connect(token: SyncToken, recoveryKey: string) {
  return createClient({ storage: createTokenStorage(token), recoveryKey })
}
```

`createTokenStorage` signs requests with the issued credentials. Alternatively,
`createSyncStorage({ did, keyId, request })` accepts a custom signed request
function. It receives a path relative to `/1.5/{uid}` (including the leading
slash and exact query) and a `RequestInit`. Return the original HTTP response
including error statuses and pagination headers. Never replay a POST.

For repeated refreshes, keep `const recoveryKey = await importRecoveryKey(keyString)`
in memory instead of retaining the string. Pass this handle to
`createClient({ storage, recoveryKey, signal })` on each refresh. It exposes
`keyId` and uses non-extractable root keys to open each snapshot's own
`crypto/keys`. Drop the handle and client when locking the UI.

### Read an existing Space directly from the PDS

For read-only access to format 3, supply an authenticated PDS request function
bound to the owner's DID. It receives a relative `/xrpc/com.atproto.space.…`
path including the query and a `RequestInit`. Forward the abort signal and
return the original `Response`, including HTTP errors. The adapter only uses
`getSpace` and `getRecord` GETs. It requires Web Crypto and
`DecompressionStream('deflate-raw')`.

```ts
import { createSpaceStorage, deriveKeyId, deriveSpaceProof, unlock } from '@at-fire-sync/client'
import type { SpaceStorageOptions } from '@at-fire-sync/client'

async function openSpace(
  did: string,
  request: SpaceStorageOptions['request'],
  recoveryKey: string,
  spaceType?: string,
) {
  const keyId = await deriveKeyId(recoveryKey)
  const proof = await deriveSpaceProof(recoveryKey)
  const storage = createSpaceStorage({ did, keyId, proof, request, spaceType })
  const snapshot = await storage.open(keyId)
  const keys = (await snapshot.getMany('crypto', ['keys'])).get('keys')
  if (!keys) throw new Error('Missing crypto/keys')
  const crypto = await unlock(recoveryKey, keys)
  const page = await snapshot.page('bookmarks', { limit: 10 })
  for (const row of page.items) {
    const value = await crypto.decrypt('bookmarks', row)
    // Validate the decrypted value before displaying it.
  }
  return { snapshot, crypto, next: page.next }
}
```

Match the deployment's `SPACE_TYPE` (default `com.nickthesick.at-fire-sync.space`).
The adapter uses the `firefox` Space key and replaces the final type segment
with `snapshot` for the collection. Keep the key and proof local. Neither is
sent to the PDS. The snapshot has no `commit` method.

Opening reads the collection catalog and pins the head and expiry cutoff.
Each `page` or `getMany` rechecks personal policy, generation and head before
following verified index and payload references. Reopen on `SyncConflictError`.
`getMany` groups requested IDs by payload page. `page` returns at most 100 rows
and visits at most 16 payload pages, newest first. Even an empty result may
have `next` when records expired. Repeat the same `after` filter with
`cursor: next` on the same snapshot until `next` is absent.

### Show the first ten links without loading the tree

```ts
async function recent(
  storage: Storage,
  recoveryKey: string,
  signal: AbortSignal,
  show: (title: string, url: string) => void,
) {
  const client = await createClient({ storage, recoveryKey, signal })
  let shown = 0
  for await (const { value } of client.bookmarks.scan({ signal, pageSize: 10 })) {
    if (value.kind !== 'bookmark') continue
    show(value.title, value.url)
    if (++shown === 10) break
  }
  return client
}

// Keep the same client and pass page.next back for “Load more”.
async function historyPage(client: Client, cursor?: string) {
  const page = await client.history.page({ limit: 25, ...(cursor && { cursor }) })
  const urls = page.items.flatMap(({ value }) => (value.kind === 'history' ? [value.url] : []))
  return { urls, next: page.next }
}
```

`pageSize` caps rows per request; `limit` caps rows across the entire scan.
`scan({ limit: 10 })` counts **rows**, including folders and tombstones.
Filtering for ten links might scan everything. Order is descending Sync
`(modified, id)`, not visit time or folder order. For one folder, batch
`client.bookmarks.getMany(folder.children)` and follow `children` order,
handling missing IDs. A complete tree requires all relevant pages. Tabs and
passwords use the same read API; `client.collection(name)` returns `unknown`
values for app validation. Treat URLs as untrusted and keep secrets out of logs.

### Display a partial library

Reads fail on decryption or decoding errors by default. For a best-effort
display, explicitly report skipped records and mark the result incomplete:

```ts
const skipped = new Set<string>()
for await (const row of client.bookmarks.scan({
  signal,
  concurrency: 8,
  onUnreadable(id) {
    skipped.add(id)
  },
})) {
  display(row)
}
if (skipped.size) showIncompleteLibrary(skipped.size)
```

Only yielded rows count toward `limit`. Cancellation, storage failures and
callback errors still stop the scan. Use strict reads for restores and
incremental checkpoints. Scans decrypt one row per pull by default. For full
scans, `concurrency` (1–8) decrypts a batch within the current page in parallel,
preserving order. Breaking can discard the rest of that batch but never
requests another page or reports unreadable rows beyond the break.

### Read changes since a previous snapshot

`client.collections` maps collection names to their Sync modification times in
Unix seconds. It comes from the opening request and includes system collections.
Use `await client.bookmarks.get(id)` for a single row (`undefined` if missing).

```ts
const after = previous.collections.get('bookmarks')
const current = await connect(token, recoveryKey)
for await (const row of current.bookmarks.scan({ after })) {
  // Apply by ID, including value.kind === 'deleted' tombstones.
  await applyBookmark(row)
}
```

`after` filters on the server, strictly newer than the supplied time. Omit it
for an initial scan. Repeat the same `after` with each `page()` cursor. Save the
current collection timestamp only after processing all pages successfully.
Use a full refresh for account or generation changes, resets, expired records
or hard deletions: this query returns current rows, not a complete event log.

### Typed collections and custom data

Every collection below supports `get`, `getMany`, `page`, `scan`, `create`,
`update(id, patch)` and `delete(id)`. Writes return `committed` with an ID,
`conflict` or `unknown` (see [bookmark writes](#bookmark-writes)). Reopen after
each commit. Deletes write encrypted tombstones. An edit reads just the target
and sends one conditional POST. Updates preserve unedited fields; supplying an
array replaces that array.

| Client property | Sync name     | Write semantics                                                                                                       |
| --------------- | ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `history`       | `history`     | One URL per record. Visits take `dateMicros` and a numeric transition `type`. 60-day TTL.                             |
| `tabs`          | `tabs`        | One record per device. Pass the Sync device `id`, `clientName` and `tabs`; `lastUsed` is in seconds. 180-day TTL.     |
| `passwords`     | `passwords`   | HTTP(S) origins. Specify `httpRealm` for HTTP auth or `formSubmitURL` for a form.                                     |
| `forms`         | `forms`       | Autocomplete `{ name, value }`. Three-year TTL.                                                                       |
| `addresses`     | `addresses`   | Pass fields such as `name`, `country` and `'postal-code'` directly. Read them under `value.entry` (v1).               |
| `creditCards`   | `creditcards` | Pass `'cc-number'` as digits, `'cc-exp-month'` and `'cc-exp-year'` as numbers. Read under `value.entry` (v3).         |
| `preferences`   | `prefs`       | Create uses the Firefox desktop application ID. Patches merge `value` by preference name; `null` resets a preference. |
| `extensions`    | `addons`      | Create with `{ addonID, enabled }` for Firefox AMO. Update `enabled` by Sync record ID.                               |

These are Sync records. Devices can overwrite their tab snapshots; writing one
doesn't open or close browser tabs. Firefox decides which preferences and add-ons
to apply. `extensions` describes add-on installation state, not extension storage.

```ts
const result = await client.forms.create({ name: 'city', value: 'Kyoto' })
if (result.status === 'committed') {
  const fresh = await connect(token, recoveryKey)
  const row = await fresh.forms.get(result.id)
  if (row?.value.kind === 'form') showSuggestion(row.value.value)
}
```

For app-owned encrypted JSON, use `client.custom('notes')`. Supply your own
unique ID on creation. Patches merge top-level fields. `id` and `deleted` are
reserved. `client.collection(name)` still provides raw decrypted reads of
known and custom collections.

```ts
await client.custom('notes').create({ id: crypto.randomUUID(), title: 'Reading', tags: [] })
```

### Decrypted Firefox password records

`client.passwords` exposes a simplified login view (`kind`, `hostname`,
`username`, `password` and optional form/realm fields). Use `client.collection('passwords')` to inspect the
full decrypted payload. Validate it before use.

This is the complete login from a [Firefox ESR 153.9.0 test](../../test/e2e/desktop/firefox.py)
with synthetic credentials, [decrypted offline](../../test/e2e/desktop/offline.ts)
using only the recovery key and the simulated provider's Space records:

```json
{
  "id": "{13a10008-2e88-42b1-b14c-7a9f2a0807f8}",
  "hostname": "https://example.org",
  "formSubmitURL": "https://example.org",
  "httpRealm": null,
  "username": "at-fire-sync-login",
  "password": "at-fire-sync-password",
  "usernameField": "username",
  "passwordField": "password",
  "timeCreated": 1797378051625,
  "timePasswordChanged": 1797378051625
}
```

For HTTP authentication, expect `httpRealm` instead of `formSubmitURL`.
The unused field can be null or absent. The username and HTML field names
can be empty. Treat timestamps as optional Unix milliseconds.

[Mozilla Application Services](https://github.com/mozilla/application-services/blob/main/components/logins/src/sync/payload.rs)
defines three more fields that were absent from this desktop record:

| Field                          | Meaning                                           |
| ------------------------------ | ------------------------------------------------- |
| `timeLastUsed`                 | When the login was last used                      |
| `timesUsed`                    | Number of uses                                    |
| `timeLastBreachAlertDismissed` | When a breach alert was last dismissed, or `null` |

Handle `{ "id": "…", "deleted": true }` as a tombstone before checking
login fields. `passwords.update` preserves unknown top-level fields as
[Firefox Desktop](https://github.com/mozilla-firefox/firefox/blob/main/services/sync/modules/engines/passwords.sys.mjs)
does. Rebuilding the payload from the simplified view would discard metadata.

### Storage and crypto also work separately

```ts
async function inspect(storage: Storage, recoveryKey: string, ids: string[]) {
  const snapshot = await storage.open(await deriveKeyId(recoveryKey))
  const keys = (await snapshot.getMany('crypto', ['keys'])).get('keys')
  if (!keys) throw new Error('Missing crypto/keys')
  const crypto = await unlock(recoveryKey, keys)
  const rows = await snapshot.getMany('bookmarks', ids)
  const titles = new Map<string, string>()
  for (const row of rows.values()) {
    const value = await crypto.decrypt('bookmarks', row)
    if (value && typeof value === 'object' && 'title' in value && typeof value.title === 'string')
      titles.set(row.id, value.title)
  }
  return titles
}
```

The app supplies authenticated storage. Only the derived key ID goes to it.
`unlock` also works offline with cached [crypto/keys](../../test/integration/sync/portable.test.ts)
and the full recovery key. Reuse the collection key (or default) per session.
Reject integrity failures rather than skipping rows; earlier results may already
be visible. Use storage directly for non-encrypted records such as `meta/global`.

### What does a page cost?

- A cold format 3 read checks Space policy, generation and head, then needs
  `crypto/keys` and the relevant index and payload chunks. In the [server
  benchmark](../../docs/load.md), 101 recent history rows took 8 calls cold
  (3 checks + 5 chunk GETs), **excluding SDK key setup**. This isn't a browser budget.
- Opening the client makes two Sync requests: collection metadata and `crypto/keys`.
  Each subsequent page is one Sync request for up to 100 rows. `getMany` batches
  up to 100 unique IDs; IDs containing commas require individual requests.
  Each Sync request can require multiple PDS reads. `break` stops further pulls;
  pass `signal` to each operation to cancel pending work.
- The server supplies `X-AT-Sync-Revision`. A signed `revision` query pins the
  Space head across requests. If another device publishes changes or expiry
  shifts the collection, reads throw `SyncConflictError`. Open a fresh client
  and restart the scan. Cursors only work on the original client and collection.

### Bookmark writes

`createClient` requires an authenticated adapter with atomic conditional writes.
Write permissions are checked by the server at publication. Offline decryption
remains available via `unlock`.

```ts
async function rename(client: Client, id: string, title: string) {
  // Use the same client that displayed the link.
  const result = await client.bookmarks.update(id, { title })
  switch (result.status) {
    case 'committed':
      return 'Refresh to see your change.'
    case 'conflict':
      return 'Reload and review the newer version.'
    case 'unknown':
      return 'Check whether it saved before retrying.'
  }
}
```

`client.bookmarks.create({ parentId: 'toolbar', title, url })` adds an HTTP(S)
link. Use `update(id, { title })` to rename a link or user folder, or pass
`url` to edit a link. `delete(id)` removes a link, separator or **empty** user folder
and publishes its encrypted tombstone together with the parent change.

```ts
// Each example starts with a freshly opened client.
await client.bookmarks.createFolder({ parentId: 'toolbar', title: 'Reading', position: 0 })
await client.bookmarks.createSeparator({ parentId: 'toolbar', position: 1 })
await client.bookmarks.move(itemId, { parentId: destinationId, position: 2 })
await client.bookmarks.reorder(folderId, orderedChildIds)
```

For links and folders, `position` is the zero-based **final** index; omit it
to append. `reorder` requires every current child ID exactly once, including
separators and unsupported items. It reads and writes only the parent. Use
the folder's `children` array, not scan order, to build the list.

Moving across folders publishes the item and both parents atomically. Folder
moves check destination ancestors to prevent cycles without scanning the subtree.
Built-in roots (`toolbar`, `menu`, `mobile`, `unfiled`) can hold and reorder
children but cannot themselves be moved, renamed or deleted.

Reopen after a commit. Even unrelated changes can cause a conflict. An
`unknown` result means publication could have succeeded; check before retrying.
The SDK tests use synthetic records and the Sync backend with a simulated
Space. Verify edits in a disposable Firefox profile before relying on them.
