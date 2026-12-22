# Changelog

## Unreleased

- Operators can [close sign-ups](docs/self-hosting.md#close-sign-ups) and invite
  accounts by DID. Existing Sync users keep access.

- [Manage Firefox bookmarks and Zen live tabs](docs/guide.md#manage-bookmarks)
  in the browser. The general-purpose decrypted record viewer has been removed.
- The website now uses Nuxt 5 alpha. Mobile setup guides have their own
  paths: `/setup/ios` and `/setup/android`.
- [Run multiple replicas](docs/cluster.md) with a shared PostgreSQL database.
  SQLite remains the default for a single process.
- **Before upgrading:** This server requires [format 3](docs/self-hosting.md#backups-upgrades-and-sessions).
  It replaces the profile-wide limits listed for 0.1.0 with indexed pages.
  Individual record, upload and provider limits still apply.

## [0.1.0](https://github.com/nperez0111/at-fire-sync/releases/tag/v0.1.0) — 2026-12-14

### Added

- Connect Firefox’s built-in Sync to an Atmosphere account with a personal Space.
  Choose what to sync in Firefox and use the same recovery key on each device.
- Unlock an encrypted recovery-key backup with a compatible passkey, or
  use the saved key directly. Pair a phone by QR code or sign in manually.
- Review recent Sync activity, rename devices and disconnect a device
  without erasing its local Firefox data.
- Delete the local account after fresh authorization. Keep the Space by
  default, or explicitly erase Sync data and passkey backups too.
- [Recover on another installation](docs/portability.md) with the same
  Atmosphere account, Space and saved recovery key.
- Reset Sync after losing access to the key. **Reset deletes synced records
  and passkey backups.** [Back up local data first](docs/guide.md#lost-your-recovery-key).
- [Self-host](docs/self-hosting.md) the account and Sync endpoints on one
  HTTPS origin. Snapshot uploads reuse unchanged chunks.

### Known limits

- [Client verification](docs/guide.md#compatibility-and-limits) varies by
  platform. Physical Android, iPad and mobile QR flows still need confirmation.
- Send Tab relies on polling. A sleeping device won’t receive a push wakeup.
- Each key generation is limited to 32 MiB of serialized collection data
  and a 64,000-byte manifest. Provider quotas may be lower.
