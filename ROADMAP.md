# AT Fire Sync roadmap

The next milestone is a repeatable bookmark transfer between desktop and a
phone that still works after restart and token renewal. A successful sign-in
or an authenticated request alone doesn’t prove the receiving device can
decrypt and display the bookmark.

See the [README](README.md) for current setup, deployment and limitations.

## Shipped

- **Independent sign-in:** Firefox discovers the account and Sync endpoints
  on one origin. AT OAuth verifies identity, and a browser-generated recovery
  key lets a second profile decrypt the same data.
- **Unified deployment:** One service handles sign-in and SyncStorage on one
  HTTPS origin. One AT authorization grants access to the user's personal Space.
- **Device management:** Users can rename and disconnect devices. The
  server checks revocation even for already-issued storage credentials.
- **Desktop verification:** Two Firefox ESR profiles transferred an encrypted
  bookmark. The automated test uses an in-memory Space. An earlier prototype
  also transferred a bookmark through a real PDS.
- **Mobile sign-in:** iPhone sign-in and authenticated Sync traffic were observed.
  Automated tests exercise iOS and Android sign-in, key delivery and QR pairing.

## Next: verify mobile sync

Use a disposable AT identity and a fresh desktop profile. Record the Firefox
and OS versions, exact settings and any restart required. Never record recovery
keys, raw OAuth URLs, cookies or authorization headers.

| Client or flow        | Evidence still needed                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| iPhone manual sign-in | Create a bookmark on each device and confirm both transfers. Edit one and delete the other, then check both profiles. |
| iPhone QR pairing     | Scan a real code with **Ready to Scan**, compare numbers, approve and sync. Check cancellation, expiry and replay.    |
| Android               | Confirm the custom account setting on a release build, complete native sign-in and run the same bookmark checks.      |
| iPad                  | Verify the settings path and transfer on an iPad before treating iPhone results as evidence for both.                 |

For each client, repeat Sync after restart and after the one-hour token expires.
Disconnect the phone, confirm it loses access while desktop keeps syncing, then
reconnect with the saved key. Publish verified steps in the setup guide with the
tested versions. Keep manual sign-in available independently of QR pairing.

## Next: make larger profiles practical

Today a single changed record can trigger a full snapshot rewrite. The current
limit is 3,840,000 serialized bytes per key generation. Raising it alone would
increase transfer costs and make PDS write quotas easier to hit.

1. **Measure the cost.** Track PDS calls, bytes read and written, and latency
   for initial sync, an unchanged sync and a one-bookmark edit. Include profiles
   near the limit. Report sizes and timings without collecting record contents.
2. **Make failures understandable.** Distinguish an oversized snapshot, provider
   quota, expired authorization and unavailable Space. Verify each failure
   preserves the last committed state and gives the user a useful next step.
3. **Reduce write amplification.** Prototype reusing unchanged chunks or
   splitting snapshots by collection. Compare against the measurements above.
   Preserve conditional writes, batch visibility, deletion timestamps and
   isolation between key generations. Acknowledge a write only once its commit
   is confirmed in the Space.
4. **Reclaim unused records safely.** Test interrupted uploads, concurrent writers
   and lost commit responses. Cleanup must never delete live or in-progress data
   or allow a stale writer to win. Demonstrate migration and rollback on a copy
   of an existing Space before changing the default format.

## Compatibility and recovery

- Run the [Mozilla SyncStorage 1.5](https://mozilla-services.github.io/syncstorage-rs/syncstorage/api-1.5.html)
  integration cases against the built Nitro server. Adapt credential issuance
  for our Hawk IDs rather than assuming Mozilla Tokenlib. Document unsupported
  behavior and keep regression tests for encoded paths, preconditions, TTL,
  batches and destructive requests.
- Repeat the live PDS trial on the current deployment. Test provider
  reauthorization and restoring SQLite with its original key volume. Confirm
  existing devices can sync again without creating a new Space or key generation.
- Verify history, tabs and logins separately before making collection-specific
  promises. Investigate transient desktop `UNVERIFIED_ACCOUNT` messages and the
  unsupported device notification endpoint. Manual sync currently works without push.
- Document recovery when a device, provider grant or server backup is lost.
  Keep loss of the recovery key distinct: a new key cannot decrypt old records.

## Optional: Mozilla account sign-in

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
