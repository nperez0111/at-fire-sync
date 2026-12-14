# AT Fire Sync

Use Firefox’s built-in Sync with your AT Protocol account. Firefox stores its
Sync records in a personal [Space](https://atproto.com/guides/spaces) on your
Personal Data Server (PDS). You don’t need a Mozilla account or a browser extension.

[Setup guide](https://at-fire-sync.nickthesick.com/setup) · [Manage devices](https://at-fire-sync.nickthesick.com/settings/clients) · [Privacy](https://at-fire-sync.nickthesick.com/privacy) · [Roadmap](ROADMAP.md)

## What works today

| Firefox client                                                    | What we’ve verified                                                                                                                                                        |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Desktop](https://at-fire-sync.nickthesick.com/setup)             | Firefox ESR synced existing bookmarks, history, a saved login and an open tab between two profiles in a test Space. An earlier live PDS trial verified a bookmark.         |
| [iPhone and iPad](https://at-fire-sync.nickthesick.com/setup#ios) | Two-way sync between iPhone and desktop confirmed. QR scanning and iPad use still need device confirmation.                                                                |
| [Android](https://at-fire-sync.nickthesick.com/setup#android)     | Firefox 162 on an Android 17 emulator completed native sign-in and synced to a live personal Space. Physical devices and cross-device bookmark transfer remain unverified. |

Keep a separate backup of your data. Each key generation supports
up to **32 MiB of serialized collection data** and a **64,000-byte manifest**.
The manifest or provider quota can limit effective capacity sooner.

## Connect Firefox

You need an AT account whose PDS supports personal Spaces. Use the hosted
server below or substitute your own HTTPS origin, without a trailing slash:

```text
https://at-fire-sync.nickthesick.com
```

1. **Point Firefox at AT Fire Sync.**
   - **Desktop:** Use your current profile. If signed in to Mozilla, sync now,
     then sign out and keep your data on this device. Leave any option to delete
     local data unchecked. Open `about:config` and set
     `identity.fxaccounts.autoconfig.uri` to the origin above.
   - **iPhone or iPad:** While signed out, open Firefox Settings and tap the
     Firefox version row five times. Scroll back up to **Advanced Sync Settings**.
     Enable only **Use Custom FxA Content Server**. Paste the origin into
     **Custom Account Content Server URI**. Leave the other three switches off.
   - **Android:** Enable [Sync Debug](https://at-fire-sync.nickthesick.com/setup#android), set the custom Mozilla account server, then stop and reopen Firefox.
2. **Start sign-in from Firefox Settings.** On iOS, choose **Use Email Instead**.
   Check that the page opens on your server, enter your AT handle and approve
   access to your Space. Opening the website in a tab won’t connect a profile.
3. **Save your recovery key.** Your browser generates it automatically. Save
   your AT handle as the username and the key as the password for this site.
   If your manager doesn’t offer to save it, copy it manually or download it
   and keep the file private. Confirm you saved it to connect Firefox.
   On subsequent devices, use the same server, AT account and passkey or saved key.
   **Signing back in to your AT account cannot recover a lost Sync key.**
4. **Check the transfer.** Enable bookmarks on both devices, create a bookmark
   on one and select **Sync Now** on both. Look for it on the second device.
   If it’s missing, keep the working profile intact and check `about:sync-log`
   on desktop.

The website keeps you signed in across restarts with a secure HTTP-only cookie
that renews on account visits and expires after a year of inactivity. Sign out
on shared computers. Separately, the browser keeps one AES-GCM encrypted
copy in local storage. Open [/pair](https://at-fire-sync.nickthesick.com/pair)
in the same browser to pair a mobile device without retyping the key. You can
also download it again or add a passkey from Account → Passkeys & recovery.
The wrapping key is specific to the session, account and Sync generation and
expires 15 minutes after sign-in or a manual pairing unlock. Viewing the
dashboard or using a cached key does not extend this window.
Sign-out, expiry or reset makes the local copy unusable. Keep your own backup.

### Unlock with a passkey

Open [Passkeys & recovery](https://at-fire-sync.nickthesick.com/settings/recovery)
to add, rename, test or remove up to 10 passkeys per account on this server.
Unlock with a passkey to view or download your recovery key. Before removing
your last passkey, you must enter that key to confirm you have a copy.

On subsequent sign-ins, approve AT access first, then choose **Unlock with passkey**
on the connection or QR page. The browser uses WebAuthn PRF to wrap the key with
AES-GCM. Each passkey protects a separate copy of the same key in your personal Space.
Keep the original recovery key for unsupported browsers, moving servers, or loss
of access to your passkey. A Sync reset deletes the encrypted backups too.

Some providers can store a passkey without supporting PRF. If setup reports
that the passkey isn’t linked, choose another provider or save a recovery key
in your password manager. A vault entry alone doesn’t confirm a Sync backup.

### Lost your recovery key?

Check backups and save local copies first. Stop any other server using this
Firefox Space. From Firefox sign-in or account settings, choose **Forgot your
recovery key?**, sign in again with the same AT account, then type `DELETE`
to confirm. This permanently deletes the Firefox Sync snapshot collection’s
records and disconnects every device and browser session on this server.
It does not erase local copies or other AT collections.

If interrupted, return to the reset page and retry. Sync stays blocked once
deletion starts until the server verifies the collection is empty. Generate
and save a new key, then reconnect each device with it.

### Pair a phone or disconnect a device

To try [QR pairing](https://at-fire-sync.nickthesick.com/pair), configure the
same origin on the phone first. On the computer, sign in at `/pair`
and enter the saved key if prompted. Each code lasts up to two minutes and
refreshes automatically with 20 seconds left while your key is unlocked.
In Firefox on the phone, choose **Ready to Scan**.
Scan the code, compare the numbers on both screens, approve on the
computer and finish on the phone. Use manual sign-in if scanning fails.

At `/settings/clients`, you can rename or disconnect devices. Disconnecting
blocks further authenticated Sync requests immediately, even with an existing token.
Disconnecting doesn’t erase a device’s local data. To return to Firefox defaults,
sign out in Firefox and reset the custom account setting.

## Where your data goes

- **Identity:** AT OAuth verifies your account. The server links your stable
  account identifier (DID) to a key fingerprint, so changing your handle doesn’t
  create a new Sync account. Handle suggestions send typed prefixes to
  [WAOW](https://typeahead.waow.tech/llms.txt) and load avatars from `cdn.bsky.app`.
  You can submit a full handle even when suggestions are unavailable.
- **Keys:** The sign-in page generates or reads the recovery key in your browser
  and encrypts the Sync key for Firefox’s temporary public key. You must trust
  the operator serving that JavaScript. Firefox encrypts most record payloads;
  the personal Space policy controls access but doesn’t itself encrypt data.
  Record IDs, timestamps and some Sync metadata remain visible to the PDS.
- **Storage:** Each request checks the Space policy and current revision. A bounded
  48 MiB memory cache reuses verified immutable chunks. The server still assembles
  the whole profile, but only uploads changed chunks and publishes a new manifest
  under a revision guard. Retired chunks are reclaimed after or during publication.
  Interrupted uploads can leave orphans. Revision guards remain to reject stale writers.
  Only format 2 snapshots with a collection manifest are supported.
- **Dashboard:** `/settings` shows the latest successful storage request per device,
  visible payload bytes, record counts, errors and a local saved-key check. These
  measurements exclude expired records, chunk encoding and provider overhead.
  Successful traffic doesn’t prove the receiving browser decrypted a particular item.
- **Send Tab:** Compatible devices can enqueue and poll commands. Messages are
  retained for up to 28 days, at most 256 per device. No push wakeups are sent.
- **Server state:** SQLite holds OAuth grants, device registrations, account
  links and pending batches. A copy of the Space alone won’t restore a running
  installation. Server backups don’t replace your personal recovery key either.

## Self-hosting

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

Check `/health` for an HTTP and SQLite read check. Verify that
`/.well-known/fxa-client-configuration` points at your origin and that the AT
provider can fetch `/client-metadata.json` and `/jwks.json` without signing in.
Health alone doesn’t test the PDS. The optional `compose.backbone.yaml` override
replaces host ports with an external `backbone` network for a containerized proxy.

### Backups, upgrades and sessions

See [operations](docs/operations.md) for encrypted backups, restore drills and releases.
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
  The [draft lexicons](lexicons/) are unpublished while testing.
- Browser sign-in renews for a year on visits. The separate local recovery
  key unlock lasts 15 minutes or until sign-out. Firefox access and storage
  tokens last up to an hour. Desktop authentication and mobile refresh renew
  a 180-day inactivity window at most once per day.
- Compose uses a confidential AT OAuth client with ES256 `private_key_jwt`.
  Your AT provider controls grant lifetime. If it requires reauthorization,
  sign in at `/settings` with the original identity.

## Development

Use Node.js 24 and pnpm. Docker is required for the Firefox test.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm check
corepack pnpm test
corepack pnpm build
corepack pnpm test:desktop
corepack pnpm exec tsx test/benchmark.ts
```

`check` runs TypeScript, lint and formatting checks. Vitest exercises the HTTP
handlers, simulated mobile clients, device revocation and storage failure cases.
The desktop test runs Firefox ESR in an offline container with two populated profiles,
local TLS, a fixed DID and an in-memory Space. It seeds data before changing the
account server, checks encrypted storage and verifies that the receiving profile
keeps its existing bookmark alongside incoming bookmarks, history, logins and tabs.

Run `uv run test/mozilla.py -q -rs` to fetch the pinned Mozilla SyncStorage
suite and exercise the route handlers with local credentials. This bypasses the
production Nitro build. The current baseline is 59 passes, three skips and five
strict expected failures. See [the roadmap](ROADMAP.md) for compatibility gaps.

To run the build locally, set `ORIGIN` to your public HTTPS origin and run
`HOST=127.0.0.1 PORT=8000 corepack pnpm start`. Set `DB` to override the default
`unified.sqlite` path. Without `DB_KEY_FILE` (a file containing 64 hex digits), local
database values are plaintext. Without `OAUTH_KEY_FILE` (a private P-256 JWK),
the AT client uses public OAuth.

See [System architecture](docs/architecture.md) for workflow ownership, credential lifetimes and storage guarantees.

| Directory                    | Responsibility                                                                |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `src/routes/`                | Nitro filesystem routes, one file per HTTP method and path                    |
| `src/app/`, `src/http/`      | Runtime composition, request handling, response and session policies          |
| `src/core/`                  | Encrypted SQLite state, cryptography, locks and networking                    |
| `src/oauth/`, `src/account/` | AT authorization, browser sign-in, pairing, settings and recovery             |
| `src/firefox/`               | Firefox credentials, grant lifecycle, devices and commands                    |
| `src/sync/`                  | SyncStorage 1.5 authentication, operations, batches and diagnostics           |
| `src/space/`                 | Personal Space policy, generation checks and snapshot publication             |
| `src/ui/`, `src/client/`     | Hono JSX pages, JSX DOM pairing controls, browser keys and Firefox WebChannel |

## License

AT Fire Sync is licensed under the [Mozilla Public License 2.0](LICENSE).
The bundled Allo font is distributed under the [SIL Open Font License 1.1](public/allo-OFL.txt).
