# Recover Sync on another server

You need access to the **same AT account** (same DID), the **original Sync
recovery key**, and the existing personal Space. The new server must use the
same [Space type and collection](self-hosting.md#backups-upgrades-and-sessions).
You don't need the old server's database, signing keys or browser sessions.

**Restoring the server and recovering your data are different operations.**
To restore the same installation, use a consistent database backup and its
original `DB_ENCRYPTION_KEY`. A populated database with a missing signing key
won't start. If those keys are lost, start with a separate empty database,
authorize the new installation and follow the steps below. Keep the original
database untouched. Don't copy it to a new origin to move your account.

If the server reports an unsupported format, **don't reset**. Ask the operator
to check the Space format and conversion options. Never send them your recovery
key. Neither a server backup nor an AT login can reconstruct missing encrypted
records or replace a lost key. Keep a separate backup of your Firefox profile.

You can sign in to the new server’s website before connecting Firefox.
**Overview → Storage** can show totals. **Account → Data** lists collection
names, counts and sizes. This read-only check doesn’t create a Sync
link or authorize a device. Unavailable totals don’t prove the Space is empty.
If the automatic retry fails, choose **Retry loading totals**. If asked to
**Sign in again**, use the same AT account and approve Space access.

**Synced devices** can be empty on the new server even if you see familiar
names in **Devices in your Space**. Those read-only records
show when Firefox updated them. Rename or disconnect devices on the server
where they’re registered. Choose **Add a device** on the new server to reconnect.

Use your original recovery key to open encrypted records. If the new server
can verify the existing Space, you can also [open your data](guide.md#unlock-sync-data-in-your-browser)
before connecting Firefox. The saved browser key doesn’t transfer. Any edits
you save change the same Space.

1. If the old server is available, open `/settings/recovery` → **Recovery key
   options** → **Check key locally** to verify the saved key. Finish syncing.
   Back up your Firefox profile. Stop syncing to the old server and revoke
   its AT access before switching. Keep your local data when signing out.
2. Configure Firefox for the new server using its setup guide. Sign in with
   the same AT account and grant access to your Space.
3. Choose **Use your recovery key** and enter the entire saved key, including
   the timestamp and hyphen. Passkeys from the previous host don't unlock
   this one. If asked to **save a new key**, stop and check the account and
   Space configuration. Resetting Sync deletes the synced copy.
4. Sync and check a known bookmark or saved login. Reconnect each device
   and add new passkeys if desired. Device registrations, local grants and
   pending commands belong to the old installation.

**Open tabs:** Firefox ESR hides tabs from devices that aren't registered
on the new server, even when their encrypted records can still be read.
Bookmark important tabs before moving, or reconnect the device that has
them open and let it sync again.

## Reproduce the recovery test

Run `pnpm test test/integration/sync/portable.test.ts test/integration/space/portability.test.ts` for the
protocol checks. The new host rejects a well-formed wrong key without
creating a link, issuing device credentials or changing the Space. A correct
key allows a fresh token exchange. The test checks that the old Hawk
credentials fail, then reads `crypto/keys` with the new credentials,
verifies its HMAC and decrypts it using the saved key.

CI runs the Firefox recovery drill with `pnpm test:desktop`. The drill runs
without external networking. It uses real Firefox ESR and the application's
routes, with simulated AT OAuth consent, Space provider and first-host
passkey authenticator.

- On `127.0.0.1:8443`, Firefox creates a key and syncs a bookmark, history
  visit, saved login and open tab. A second profile checks same-host passkey
  recovery.
- The test shuts down that server, discards the profiles and starts a new
  process on `127.0.0.2:8443` with an empty database and a new database key.
  The replacement publishes a different OAuth signing key. Only the
  simulated provider's JSON records persist as account data.
- Between installations, `test/e2e/desktop/offline.ts` uses only those records
  and the saved recovery key to verify and decrypt `crypto/keys` and the
  Firefox login. It checks the recovered credentials against the synthetic
  test login and prints only a success message.
- A third profile signs in under the same DID. It checks that no old
  passkey is offered, tries a wrong key, verifies the Space is unchanged,
  then retries with the saved key. Firefox must restore the bookmark, visit
  and login and retain a local bookmark. The test also uses Firefox's own
  authenticated storage client and recovered collection key to fetch, verify
  and decrypt the original tab record on the new host. It reports separately
  whether Firefox lists that tab in Synced Tabs.
- The recovered profile adds a bookmark. A fourth, clean Firefox profile
  must retrieve that encrypted update and the original data using the same
  saved recovery key.

This tests recovery across origins. It doesn't test a live provider's OAuth
consent screen, Space support or data retention.
