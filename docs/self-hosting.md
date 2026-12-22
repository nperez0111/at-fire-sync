# Self-hosting AT Fire Sync

## Install with Docker Compose

Start with one `sync` service, one HTTPS origin and one SQLite database.
For multiple replicas, use [PostgreSQL and the cluster example](cluster.md).
The same AT authorization covers sign-in
and access to SyncStorage records. The service checks or creates the personal
Space when you connect.

For a **new installation**, install Docker with Compose and OpenSSL. Choose a public
HTTPS origin. Replace `https://sync.example.org` below with your origin, without
a path or trailing slash. Generate the database encryption key **once**:

```sh
mkdir at-fire-sync
cd at-fire-sync
base=https://raw.githubusercontent.com/nperez0111/at-fire-sync/main
curl -fsSLO "$base/compose.yaml"
(
  umask 077
  set -C
  key=$(openssl rand -hex 32) || exit 1
  printf 'ORIGIN=https://sync.example.org\nDB_ENCRYPTION_KEY=%s\n' "$key" > .env
)
docker compose up -d --wait --pull always sync
curl -fsS http://127.0.0.1:8000/health
```

Compose pulls `ghcr.io/nperez0111/at-fire-sync:main`. Only `ORIGIN` and
`DB_ENCRYPTION_KEY` (64 hex digits) are required. The default project,
`at-fire-sync`, uses one volume, `at-fire-sync_sync`, mounted at `/data`.
On first start the server generates a private OAuth signing JWK and stores
it encrypted in SQLite. It reuses that key on subsequent starts.
Large Firefox downloads also use temporary files on this volume. Leave
free disk space for simultaneous downloads. When using a custom read-only
image configuration, set `TMPDIR` and `SQLITE_TMPDIR` to a writable
disk-backed directory owned by the service user.

Protect `.env` with `chmod 600 .env`. Never commit it or share the output of
`docker compose config`, which includes the key. Save `DB_ENCRYPTION_KEY`
in a password manager separately from your database backups. A new key
cannot decrypt an existing database.

**Existing installation?** Keep the same origin and database encryption key.
Check the project name with `docker compose ls` and verify the data volume
with `docker volume ls`.
If your project has a different name, export `COMPOSE_PROJECT_NAME` with that
name in every shell before running Compose or the scripts. The shell scripts
don’t read `.env`. Changing the project name can start an empty database.

## Close sign-ups

Sign-ups are open by default. To limit a new server to invited accounts, add
these lines to `.env` before first start, replacing the example with your DID:

```dotenv
SIGNUPS=closed
SIGNUPS_ALLOW=did:plc:abcdefghijklmnopqrstuvwx
```

Separate multiple DIDs with commas or whitespace. Omit `SIGNUPS_ALLOW` to
accept only accounts that have already connected Firefox here. The server
checks the DID returned by the sign-in provider. Handles, unknown `SIGNUPS`
values and a nonempty allowlist in open mode cause configuration errors.

After changing `.env`, run `docker compose up -d --wait sync`. Use the same
settings on every replica. To reopen registration, remove both settings.

Once someone finishes setup, they can return even if you remove their DID
from the list or they reset Sync. Deleting the account removes that access;
a listed DID can still register again. Signing in without finishing setup
doesn’t reserve a place, even with an active browser session.

## Build from source

For local development, follow the [Nuxt dev server instructions](development.md).
To package a deployment, use Bash, Docker and OpenSSL. The image check starts
a disposable PostgreSQL container. From the repository root, configure `.env`
as above for a new installation. Add `AT_FIRE_SYNC_IMAGE=at-fire-sync:local`
to `.env`, then run:

```sh
docker build -t at-fire-sync:local .
docker compose up -d --pull never sync
```

## Configure the reverse proxy

Proxy the public HTTPS origin to `127.0.0.1:8000`. Preserve the encoded request path,
query order, `Authorization` and conditional headers: Firefox signs the request
target. Allow requests up to 2,700,000 bytes. Disable caching, redact credentials,
query strings and bodies from logs, rate-limit requests and restrict outbound
access to private networks. Run one process per SQLite database.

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

Check `/health` for an HTTP and database read check. Verify that
`/.well-known/fxa-client-configuration` points at your origin and that the AT
provider can fetch `/client-metadata.json` and `/jwks.json` without signing in.
Health alone doesn’t test the PDS. Open `/setup` on your own origin to connect Firefox.

## Backups, upgrades and sessions

**Before upgrading, verify that every existing Space uses format 3.** If any
Space still uses format 2 or you cannot confirm its format, keep the compatible
release pinned by digest. This build cannot upgrade those Spaces.

If a previous upgrade was interrupted, keep writers paused and resolve any
outstanding journals with the original tooling before deploying this build or
running Space maintenance. A readable format-3 snapshot alone does not prove
cleanup finished.

Do not mix snapshots from different formats or roll out mixed-format workers.
Pin the existing image by digest before upgrading. Keep local Firefox data.
Unsupported snapshots block Sync. Keep your recovery key and profile backup,
check the server version and avoid resetting Sync. A reset erases the synced
copy and passkey backups. Restoring SQLite does not restore a Space.

Upstream CI publishes signed images after checks pass on main. Verify the
image digest and test Sync after upgrading. `/health` alone does not verify
Space compatibility.

See [operations](operations.md) for encrypted backups, restore drills and image pinning.
After backing up the `sync` volume and verifying your saved encryption key,
repeat `docker compose up -d --wait --pull always sync`
to update the published image, or repeat the source build commands for a local image.

To **move to another operator**, first verify your saved key under
**Passkeys & recovery → Recovery key options** and back
up your browser profile. Stop syncing to the old instance, revoke its AT access
and sign out in Firefox, keeping local data. Set the new origin. Use the same DID, Space type
and saved key. The server verifies the generation marker before linking. If the
Sync collection contains records but no marker, sign-in stops without changing
those records. Sign devices in again; local grants,
device names and pending commands don’t migrate. Verify a bookmark on another device. Losing the key is different from losing the server:
the Space cannot recover that key.

- Avoid `docker compose down -v`: it deletes the database and OAuth signing key.
- Keep `SPACE_TYPE` consistent and avoid two deployments writing to the same
  Space during migration. The defaults are `com.nickthesick.at-fire-sync.space`,
  key `firefox`, and collection `com.nickthesick.at-fire-sync.snapshot`.
  The collection name replaces the type’s final segment with `snapshot`.
  The default [lexicons](../lexicons/) are published under `nickthesick.com`
  and resolved through `_lexicon.at-fire-sync.nickthesick.com`. If you change
  the namespace, [publish both lexicons](https://atproto.com/guides/publishing-lexicons)
  under your own authority before sign-in. Some providers check the Space
  declaration before showing the consent screen.
- Browser sign-in renews for a year on visits. Pairing and recovery unlock
  for up to 15 minutes. [Remembered access](guide.md#unlock-sync-data-in-your-browser)
  requires a live website session check. Trusted browsers can then preview cached
  Bookmarks and Zen Spaces read-only while Space verification runs. Remote
  revocation may take effect after the preview appears. A failed check hides
  the preview; edits require successful verification.
  Firefox access and storage tokens last up to an hour. Desktop authentication and mobile refresh renew
  a 180-day inactivity window at most once per day.
- Compose uses a confidential AT OAuth client with ES256 `private_key_jwt`.
  Your AT provider controls grant lifetime. If it requires reauthorization,
  sign in at `/settings` with the original identity.
