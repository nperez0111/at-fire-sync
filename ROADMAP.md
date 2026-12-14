# AT Fire Sync roadmap

The next milestone is a repeatable bookmark transfer between desktop and a
phone that still works after restart and token renewal. A successful sign-in
or an authenticated request alone doesn’t prove the receiving device can
decrypt and display the bookmark.

See the [setup guide](docs/guide.md) for compatibility and limits, or [self-hosting](docs/self-hosting.md) to run your own server.

## Shipped

- **Independent sign-in:** Firefox discovers the account and Sync endpoints
  on one origin. AT OAuth verifies identity, and a browser-generated recovery
  key lets a second profile decrypt the same data.
- **Unified deployment:** One service handles sign-in and SyncStorage on one
  HTTPS origin. One AT authorization grants access to the user's personal Space.
- **Device management:** Users can rename and disconnect devices. The
  server checks revocation even for already-issued storage credentials.
- **Desktop verification:** Two Firefox ESR profiles transferred bookmarks,
  history, a login and an open tab using an in-memory Space. An earlier prototype
  also transferred a bookmark through a real PDS.
- **Mobile sync:** Two-way sync between iOS and desktop was confirmed by a user.
  Automated tests exercise iOS and Android sign-in, key delivery and QR pairing.

## Next: verify mobile sync

Use a disposable AT identity and a fresh desktop profile. Record the Firefox
and OS versions, exact settings and any restart required. Never record recovery
keys, raw OAuth URLs, cookies or authorization headers.

| Client or flow    | Evidence still needed                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| iPhone follow-up  | Two-way sync confirmed. Check edits and deletions after restart and token renewal.                                                |
| Mobile QR pairing | Scan a real code on iOS and Android, compare numbers, approve and sync. Check cancellation, expiry and replay.                    |
| Android           | Repeat Firefox 162’s successful emulator sign-in and live sync on a physical device. Verify bookmark transfer in both directions. |
| iPad              | Verify the settings path and transfer on an iPad before treating iPhone results as evidence for both.                             |

For each client, repeat Sync after restart and after the one-hour token expires.
Disconnect the phone, confirm it loses access while desktop keeps syncing, then
reconnect with the saved key. Publish verified steps in the setup guide with the
tested versions. Keep manual sign-in available independently of QR pairing.

## Storage at scale

The server now reuses immutable chunks per collection. With 3,400 history
records and 500 bookmarks, the synthetic benchmark wrote 4.82 MB initially,
zero bytes for an unchanged warm sync and 70.9 KB for one bookmark edit.
These are test Space measurements, not provider latency or quota estimates.

- Measure cold reads and alternating accounts near the 32 MiB profile limit.
  Avoid loading unrelated collections while preserving conditional writes,
  deletion timestamps and atomic batch visibility.
- Reclaim abandoned uploads without racing other writers. Preserve revision
  guards and test interrupted cleanup and delayed commit responses.
- Test upgrades on a copy of a real Space and verify that unsupported snapshot
  formats and missing generation markers never trigger replacement writes.

## Compatibility and recovery

- Run the [Mozilla SyncStorage 1.5](https://mozilla-services.github.io/syncstorage-rs/syncstorage/api-1.5.html)
  suite against the built Nitro server as well as the current handler harness.
  Resolve the five expected failures covering CORS, PATCH, unmatched routes
  and single-record limits. Three other cases depend on Mozilla credentials
  or reproducing batch-ID collisions.
- Repeat the live PDS trial on the current deployment. Test provider
  reauthorization and restoring SQLite with its original `DB_ENCRYPTION_KEY`. Confirm
  existing devices can sync again without creating a new Space or key generation.
- Verify Send Tab between physical devices, including offline delivery and
  expiry. The server currently queues commands for polling without push wakeups.
- Repeat the [restore drill](docs/operations.md) with a disposable live identity
  and check a server move using the saved key and the same personal Space.

## Optional: Mozilla account sign-in

See the [feasibility review](docs/mozilla.md) for the token audience and
account-linking questions blocking this option.

This proposed sign-in option would let Mozilla manage the Firefox account
and Sync keys. The same AT Fire Sync service would verify Mozilla credentials
and access the personal Space using AT authorization. It would require no
additional AT Fire Sync deployment. AT sign-in would remain the default.

Proceed only if these checks pass:

1. **Confirm mobile routing.** With disposable accounts, verify the production
   Mozilla sign-in origin and the exact custom token server URL on each release.
   Confirm that a failed exchange never falls back to Mozilla-hosted storage.
   The token server receives a Mozilla bearer token, so its operator must be trusted.
2. **Verify Mozilla credentials.** Check signature, expiry, key rotation, expected
   client, verified account UID and `https://identity.mozilla.com/apps/oldsync`
   scope. Establish whether third-party operators can verify the token formats
   clients actually send. Reject anything unverifiable.
3. **Prove ownership of both accounts.** Require a verified Mozilla UID and a
   separately authorized AT DID. Link them with explicit confirmation and a
   single-use challenge. Never infer ownership from an email or first request.
   Test unlinking, replay and cross-account attempts.
4. **Isolate key generations.** Keep Mozilla-derived data separate from AT-only
   snapshots. Test password resets, stale credentials, revocation and two-way
   bookmark transfer after restart and renewal. Existing data migration requires
   its own design and tests.

### Upstream references

- Mozilla’s [hosted accounts guide](https://github.com/mozilla-services/syncstorage-rs/blob/master/docs/src/mozilla-accounts.md),
  [token verifier](https://github.com/mozilla-services/syncstorage-rs/blob/master/tokenserver-auth/src/oauth/native.rs)
  and [token server API](https://github.com/mozilla-services/syncstorage-rs/blob/master/docs/src/tokenserver/tokenserver-api.md).
- Firefox iOS 162 [advanced account settings](https://github.com/mozilla-mobile/firefox-ios/blob/firefox-v162.0/firefox-ios/Client/Frontend/Settings/Main/Account/AdvancedAccountSettings.swift)
  and [content server tests](https://github.com/mozilla-mobile/firefox-ios/blob/firefox-v162.0/firefox-ios/firefox-ios-tests/Tests/ClientTests/RustFirefoxAccountsContentServerTests.swift).
  The tests expect a development account origin when only the token server is
  overridden. Verify the sign-in host explicitly before entering credentials.
- Mozilla’s [Docker setup](https://github.com/mozilla-services/syncstorage-rs/blob/master/docs/src/how-to/how-to-run-with-docker.md)
  and [older mobile instructions](https://github.com/mozilla-services/syncstorage-rs/blob/master/docs/src/how-to/how-to-run-sync-server.md)
  differ on menu locations and URL formats. Treat them as research leads, not
  current AT Fire Sync setup instructions.
