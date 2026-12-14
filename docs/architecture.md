# AT Fire Sync

One process serves the website, AT OAuth callback, Firefox account endpoints,
token server and SyncStorage. Nitro routes are the public interface; Hono JSX
renders the website. One origin and one SQLite store are shared. Account locks,
rate limits and outstanding restore checks are process-local.

## Where changes belong

- `app/service.ts` creates the shared runtime. Tests supply that same service
  shape to the file handlers in `test/app.ts`.
- `routes/` selects a workflow or small protocol response. `http/handler.ts`
  applies body limits, error mapping, security headers and timing. GET routes
  opt into `browser: 'renew'` (await the check) or `'background'` (public
  guides); the default reads the cookie without extending it. `http/render.ts`
  selects page policy explicitly: only `picker` allows third-party suggestions,
  and `key` prevents form submission. Never cache personalized markup.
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
  Firefox credential or UI dependencies. `core/store.ts` owns local SQLite
  queries and encrypted row access.

## Trust boundaries

| Caller                          | Authority                                         | Lifetime and invalidation                                                                                                     |
| ------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Browser                         | `__Host-session` → `browser:`                     | Renewable on account visits; provider grant removal invalidates sessions. `unlock:` is a separate short-lived capability.     |
| Desktop                         | `session:`                                        | First authenticated use pins Hawk or typed bearer. Removing the session invalidates dependent access and storage credentials. |
| Native Firefox                  | `ios-refresh:` with optional `ios-session:` alias | Refresh token for device operations, typed session for session operations. Keep legacy `ios-` keys for Android too.           |
| Profile and Sync token exchange | `access:` or `ios-access:`                        | Check scope, live parent and link binding; Sync additionally checks the key ID.                                               |
| SyncStorage                     | Signed target and `hawk-grant:`                   | Resolve the live parent again inside the account lock. Configuration discovery is public.                                     |

Authorization codes are single use. The browser generates the recovery key and
encrypts key material for Firefox. The server checks proof and generation; it
must never log credentials, recovery material, or Sync payloads.

## Persistence and failure ordering

Local keys are part of the backup format: the vault authenticates the exact key
as associated data. Device indexes support discovery, not authorization. Reset
must also invalidate unindexed grants. Keep synchronous SQLite transactions
separate from remote work.

The personal Space is authoritative for the generation and snapshot. Only
connection may initialize an empty generation. A missing head with a first
revision guard is corruption. Stage immutable chunks before publishing the head
and revision guard atomically; reconcile uncertain writes before cleanup.

Take the link lock before the Sync lock when both are needed. Reset verifies
fresh consent and the inventory revision, persists the local fence and revokes
credentials before deletion, deletes the generation last, and clears the fence
only after verifying the collection is empty. See [operations](operations.md)
for backup and cutover.
