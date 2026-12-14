# AT Fire Sync

One process serves the website, AT OAuth callback, Firefox account endpoints,
token server and SyncStorage. Nitro routes are the public interface; Hono JSX
renders the website. One origin and one SQLite store are shared. Account locks,
rate limits and outstanding restore checks are process-local.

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
