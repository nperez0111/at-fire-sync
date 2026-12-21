# Sync Firefox with your Atmosphere account

**AT Fire Sync** keeps your bookmarks, open tabs, history and saved passwords in sync across your computers and phones. It uses Firefox’s built-in Sync and stores your data in your own [AT Protocol Space](https://atproto.com/guides/spaces). No Mozilla account or extension required.

**[Set up Firefox →](https://at-fire-sync.nickthesick.com/setup)** &nbsp; · &nbsp; [Pair a phone](https://at-fire-sync.nickthesick.com/pair) &nbsp; · &nbsp; [Dashboard](https://at-fire-sync.nickthesick.com/settings) &nbsp; · &nbsp; [Self-host](docs/self-hosting.md)

[![Watch the AT Fire Sync intro — a fox in a spacesuit orbiting Earth](docs/night-flight.png)](https://at-fire-sync.nickthesick.com/intro.mp4)

<p align="center">
  <a href="https://at-fire-sync.nickthesick.com/intro.mp4"><strong>▶ Watch the 26-second intro</strong></a>
</p>

## Pick up where you left off

Open a recipe on your laptop and pull it up on your phone in the kitchen. Save a password on your phone and use it at your desk. You choose what travels between devices in Firefox’s own Sync settings.

On the web, open [Overview](https://at-fire-sync.nickthesick.com/settings) to check your devices and storage. Organize Firefox folders in [Bookmarks](https://at-fire-sync.nickthesick.com/bookmarks), manage live tabs in [Zen Spaces](https://at-fire-sync.nickthesick.com/zen) or inspect other collections as JSON under [Account → Data](https://at-fire-sync.nickthesick.com/settings/account#data).

Use a private browser. It saves your key encrypted so you can return while signed in. Choose [Lock Sync data](docs/guide.md#unlock-sync-data-in-your-browser) in the account menu to remove it. You can also [try sample bookmarks and Zen Spaces](https://at-fire-sync.nickthesick.com/bookmarks?demo) without signing in.

<p align="center">
  <img src="public/satellite.svg" width="560" alt="A tab travels from one phone to another, alongside bookmarks, passwords and history.">
</p>

## Connect your first device

Use your Bluesky or other Atmosphere account. Its server must support personal [Spaces](https://atproto.com/guides/spaces). Choose your device for a step-by-step walkthrough:

**[Desktop](https://at-fire-sync.nickthesick.com/setup#configure)** &nbsp; · &nbsp; **[iPhone & iPad](https://at-fire-sync.nickthesick.com/setup/ios)** &nbsp; · &nbsp; **[Android](https://at-fire-sync.nickthesick.com/setup/android)**

1. **Set up Firefox.** If you’re switching from Mozilla Sync, sync one last time, then sign out and keep your local data. Follow your device guide to set the account server.
2. **Connect your account.** Start sign-in in Firefox itself. Enter your handle and approve access to your Space. Save your recovery key in your password manager, then choose **Connect this profile**.
3. **Check your sync.** Choose **Sync Now** in Firefox. Check that the last sync time updates without errors. One device is enough. To test a transfer, [try a bookmark on a second device](https://at-fire-sync.nickthesick.com/setup#check).

Adding a phone by QR code? Complete only **Step 1: Set up Firefox** in the phone’s guide, then follow the [Firefox scanner and pairing instructions](https://at-fire-sync.nickthesick.com/setup#add).

## How a bookmark gets to your phone

```mermaid
sequenceDiagram
    participant Laptop as Firefox on laptop
    participant Sync as AT Fire Sync
    participant Space as Your AT Space
    participant Phone as Firefox on phone
    Laptop->>Laptop: Save and encrypt a bookmark
    Laptop->>Sync: Send encrypted changes
    Sync->>Space: Store the changes
    Space-->>Sync: Confirm the save
    Sync-->>Laptop: Bookmark saved
    Phone->>Sync: Check for changes
    Sync->>Space: Read the latest changes
    Space-->>Sync: Encrypted records
    Sync-->>Phone: Deliver the encrypted bookmark
    Phone->>Phone: Decrypt and show the bookmark
```

Your laptop can go offline once the bookmark is saved. Your phone picks it up the next time it syncs. Make a change on your phone and the same process runs in reverse.

### Who can see my data?

Firefox encrypts your bookmarks, passwords, history and tabs before they leave your device. Your storage provider can still see some metadata, such as record IDs and timestamps. The AT Fire Sync server supplies the pages that handle your key in the browser, so choose an operator you trust or [run your own](docs/self-hosting.md).

### What if I lose my key?

Your Atmosphere account gets you into your Space, but it can’t decrypt your Firefox data by itself. You can [add a passkey](https://at-fire-sync.nickthesick.com/settings/recovery) to unlock a saved copy of the key. Keep the original somewhere safe, too. If you lose both, [resetting Sync](docs/guide.md#lost-your-recovery-key) erases the synced copy but leaves data on your devices.

## Run your own server

Docker Compose needs just `ORIGIN` (your public HTTPS origin) and `DB_ENCRYPTION_KEY` (64 hex digits from `openssl rand -hex 32`). Protect `.env` and save the key separately from your database backup. The server generates its OAuth signing key and stores it encrypted in SQLite. Follow the [self-hosting guide](docs/self-hosting.md) to use the published image or build from source.

For multiple replicas behind one origin, use the [PostgreSQL cluster example](docs/cluster.md). Upgrading an existing server? Read the [format 3 conversion requirements](docs/self-hosting.md#backups-upgrades-and-sessions) first.

## Develop locally

Use Node.js 26 and the pnpm version pinned in `package.json`. Follow the [development guide](docs/development.md) to run the Nuxt 5 alpha website with `pnpm dev` on loopback and a disposable database. Try `/bookmarks?demo` to explore the library without connecting an account.

---

[Setup & troubleshooting](docs/guide.md) · [Compatibility](docs/guide.md#compatibility-and-limits) · [Trust model](docs/guide.md#trust-model) · [Privacy](https://at-fire-sync.nickthesick.com/privacy) · [Self-hosting](docs/self-hosting.md)

[Contributing](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

AT Fire Sync is licensed under the [Mozilla Public License 2.0](LICENSE). The bundled Allo font uses the [SIL Open Font License 1.1](public/allo-OFL.txt).
