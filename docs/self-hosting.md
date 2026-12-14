# Self-hosting AT Fire Sync

### One server, one AT authorization

AT Fire Sync supports one deployment model: one `sync` service, one HTTPS
origin and one SQLite database. The same AT authorization covers sign-in
and access to SyncStorage records. The service checks or creates the personal
Space when you connect. From the repository root with Docker Compose installed:

```sh
export COMPOSE_PROJECT_NAME=at-fire-sync
export ORIGIN=https://sync.example.org
sh init-keys.sh
docker compose up -d --build sync
```

Keep the same project name and origin for subsequent commands. Reverse proxy
the public HTTPS origin to `127.0.0.1:8000`. Preserve the encoded request path,
query order, `Authorization` and conditional headers: Firefox signs the request
target. Allow requests up to 2,700,000 bytes. Disable caching, redact credentials,
query strings and bodies from logs, rate-limit requests and restrict outbound
access to private networks. Run one process per database.

The service limits requests and concurrent work per connection address and
across the process, separately for login, account traffic and SyncStorage.
Behind a reverse proxy, set `TRUST_REAL_IP=1` **only** if the proxy overwrites
`X-Real-IP` with a single verified client IP and clients cannot reach the
service directly. Otherwise requests through the proxy share its budget
(including 10 login starts per minute). Set proxy body and idle timeouts
so slow uploads cannot hold admission slots indefinitely.

| Traffic                    | Requests per address / process | Concurrent per address / process |
| -------------------------- | ------------------------------ | -------------------------------- |
| Login starts               | 10 / 60 per minute             | 3 / 12                           |
| Account and browser routes | 100 / 1,000 per 10 seconds     | 12 / 48                          |
| SyncStorage                | 150 / 600 per 10 seconds       | 12 / 24                          |

`/health` is exempt. After authentication and per-account serialization,
at most three SyncStorage requests can work on snapshots at once. Respect
`Retry-After` on 429 and 503 responses.

Check `/health` for an HTTP and SQLite read check. Verify that
`/.well-known/fxa-client-configuration` points at your origin and that the AT
provider can fetch `/client-metadata.json` and `/jwks.json` without signing in.
Health alone doesn’t test the PDS. The optional `compose.backbone.yaml` override
replaces host ports with an external `backbone` network for a containerized proxy.

### Backups, upgrades and sessions

See [operations](operations.md) for encrypted backups, restore drills and releases.
To **move to another operator**, first verify your saved key in Settings and back
up your browser profile. Stop syncing to the old instance, revoke its AT access
and sign out in Firefox, keeping local data. Set the new origin. Use the same DID, Space type
and saved key. The server verifies the generation marker before linking. If the
Sync collection contains records but no marker, sign-in stops without changing
those records. Sign devices in again; local grants,
device names and pending commands don’t migrate. Verify a bookmark on another device. Losing the key is different from losing the server:
the Space cannot recover that key.

- Stop the service and back up the `sync` data volume and `sync-key` volume separately.
  Keep both `db.key` and `oauth.jwk`. Before an upgrade, verify you’re using
  the original volumes, then rerun `sh init-keys.sh`.
  It creates missing keys without replacing existing ones. A newly generated key
  cannot decrypt an old database. Avoid `docker compose down -v`.
- Keep `SPACE_TYPE` consistent and avoid two deployments writing to the same
  Space during migration. The defaults are `com.nickthesick.at-fire-sync.space`,
  key `firefox`, and collection `com.nickthesick.at-fire-sync.snapshot`.
  The collection name replaces the type’s final segment with `snapshot`.
  The [draft lexicons](../lexicons/) are unpublished while testing.
- Browser sign-in renews for a year on visits. The separate local recovery
  key unlock lasts 15 minutes or until sign-out. Firefox access and storage
  tokens last up to an hour. Desktop authentication and mobile refresh renew
  a 180-day inactivity window at most once per day.
- Compose uses a confidential AT OAuth client with ES256 `private_key_jwt`.
  Your AT provider controls grant lifetime. If it requires reauthorization,
  sign in at `/settings` with the original identity.
