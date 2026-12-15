# AT Fire Sync with shared PostgreSQL

Use `compose.cluster.yaml` **on its own** for multiple identical `sync`
processes on one Docker host. The default [single-process setup](self-hosting.md)
uses SQLite. Starting this project does not migrate that database. Never share
a SQLite volume between replicas or run both projects on the same host port.

Each replica gets its own writable `/data` volume for temporary response
files. These are local scratch files, not shared state. Budget disk space
for simultaneous full downloads and keep scratch volumes out of backups.

## Deploy

1. Provision a dedicated PostgreSQL database outside this stack. Give the
   service role permission to create and maintain its tables. Use a single
   writable endpoint reachable from containers (not host `localhost`), a
   restricted network and verified TLS. Session-level advisory locks need a
   direct database connection or session pooling, not transaction pooling.
   Budget connections for both the data and lock pools on every replica plus
   maintenance and backups.
2. Use a current Docker Compose with inline `configs.content` support. From
   the directory containing `compose.cluster.yaml`, create a private `.env`
   (mode `0600`). For a **new** database generate the encryption key once
   with `openssl rand -hex 32`. Replace all placeholders:

   ```dotenv
   ORIGIN=https://sync.example.org
   DB_ENCRYPTION_KEY=<64 hex digits>
   DATABASE_URL='postgresql://sync:<encoded-password>@db.example.org:5432/sync?sslmode=verify-full'
   ```

   Use the public HTTPS origin without a path or trailing slash. Percent-encode
   credentials in the URL. Keep the key separately in a password manager.
   Keep the same origin, key, database and `SPACE_TYPE` across restarts and
   replicas. Pin `AT_FIRE_SYNC_IMAGE` to a PostgreSQL-capable image digest
   for repeatable deployments. Never publish `.env` or rendered Compose output.

3. Validate, start two replicas and check the proxy:

   ```sh
   docker compose -f compose.cluster.yaml config -q
   docker compose -f compose.cluster.yaml up -d --wait --scale sync=2
   docker compose -f compose.cluster.yaml ps
   curl -fsS http://127.0.0.1:8000/health
   ```

   Allow a few seconds for DNS and health checks after startup. Only HAProxy
   publishes a port, on loopback. Keep the Compose network private.

## HTTPS ingress

Terminate TLS at a host reverse proxy. Accept only the configured public host,
pass its original `Host` (including any nonstandard port) to `127.0.0.1:8000`,
and preserve the **raw request target**. Firefox signs the encoded path and
query: no path normalization, decoding, redirects or query reordering. Preserve
`Authorization`, conditional headers and bodies. Allow at least 2,700,000
bytes per request, bound upload time, disable caching and keep credentials,
queries and bodies out of logs.

HAProxy removes `Forwarded`, `X-Forwarded-*` and `X-Real-IP`, then sets
`X-Forwarded-Proto: https`. Replicas use `TRUST_REAL_IP=0`, so clients share
the proxy's per-address budget on each process. Enforce client-IP and global
limits at the TLS edge. Verify `/health`, `/.well-known/fxa-client-configuration`
and `/jwks.json` through the public origin, then test a Firefox sync.

## Scale and operate

```sh
docker compose -f compose.cluster.yaml up -d --wait --scale sync=4
docker compose -f compose.cluster.yaml ps
docker compose -f compose.cluster.yaml logs --tail=100 proxy sync
docker compose -f compose.cluster.yaml up -d --wait --scale sync=2
```

Specify the desired count on every `up` (default 2, range 1–32). HAProxy
refreshes Docker DNS and checks each replica's `/health` without a proxy
restart. It consistently hashes the numeric UID in `/1.5/<uid>/…` and uses
round robin elsewhere. Affinity is a locality hint: membership changes or
failed checks can move a UID. Never rely on routing for authorization or
locking. Scaling down can interrupt in-flight requests.

Monitor replica health, database connections and latency, disk usage, and
429/503 rates. If HAProxy returns 503, check replica health and database
reachability before scaling. One host, proxy or database failure can still
take the service offline. For upgrades, back up first, drain ingress, stop
`sync`, update the image pin and repeat `up` with the desired count. Verify
health and a sync before reopening traffic.

## Back up and restore

Schedule encrypted, off-host PostgreSQL backups and regular isolated restore
drills. Keep the matching encryption key, origin, Space type and image digest
separately. SQLite volume scripts do not apply. Back up browser profiles too:
a database dump does not include remote Space records or Firefox's local keys.

For a logical backup, use compatible PostgreSQL client tools with `PGHOST`,
`PGPORT`, `PGUSER`, TLS settings and a private password file configured for
the source. Replace `sync` with the database name:

```sh
umask 077
pg_dump -Fc -d sync -f sync.dump
pg_restore --list sync.dump >/dev/null
```

Encrypt the dump before storage. Listing checks only the archive catalog.
For a drill, point the client at an isolated server and restore as the
service role into a **new empty** database:

```sh
pg_restore --exit-on-error --single-transaction --no-owner --no-acl -d sync_restore sync.dump
```

For recovery, drain ingress and stop all replicas with
`docker compose -f compose.cluster.yaml stop sync`. Restore into a fresh
database, update `DATABASE_URL`, recover the original key and image, and
bring up one replica first. Check health, signing keys and account access
before scaling back up. Restoring old state can revive revoked sessions or
lose recent grants; review access and reauthenticate devices as needed.
