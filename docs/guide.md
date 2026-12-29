# Connect Firefox to AT Fire Sync

You need an Atmosphere account whose PDS supports personal Spaces. Use the hosted
server below or substitute your own HTTPS origin, without a trailing slash:

```text
https://at-fire-sync.nickthesick.com
```

1. **Set up Firefox.**
   - **Desktop:** Use your current profile to bring your data with you or a new one to keep accounts separate. If signed in to Mozilla, sync now,
     then sign out and keep your data on this device. Leave any option to delete
     local data unchecked. Open `about:config` and set
     `identity.fxaccounts.autoconfig.uri` to the origin above.
   - **[iPhone or iPad](https://at-fire-sync.nickthesick.com/setup/ios):** While signed out, open Firefox Settings and tap the
     Firefox version row five times. Scroll back up to **Advanced Sync Settings**.
     Enable only **Use Custom FxA Content Server**. Paste the origin into
     **Custom Account Content Server URI**. Leave the other three switches off.
   - **[Android](https://at-fire-sync.nickthesick.com/setup/android):** In **Settings → About Firefox**, tap the Firefox logo five times.
     Return to **Settings → Sync Debug** and set **Custom Mozilla account server**
     to the origin above. Leave the Sync and Push server addresses empty.
     Tap **Stop Firefox**, then reopen it.
2. **Connect your account.** Start sign-in in Firefox itself.
   On desktop, choose **Settings → Sync → Sign in to sync**.
   On iOS, choose **Settings → Sync and Save Data → Use Email Instead**.
   On Android, choose **⋮ → Sign in**. Check that `/signin` opens
   on your server. Enter your handle, then approve Space access on your provider’s site.

   **Already using AT Fire Sync?** Use the same server and Atmosphere account,
   then unlock with your passkey or saved recovery key.
   If you’re unexpectedly offered a new key, **stop and verify the server address
   and Atmosphere account before replacing anything**. Keep your original key.

   **First setup?** Your browser generates a recovery key. Save
   your handle as the username and the key as the password for this site.
   If your manager doesn’t offer to save it, copy it manually or download it
   and keep the file private. Choose the downloaded `.txt` file on the same
   page to check it. The file stays on your device and is unencrypted.
   Check **I’ve saved my recovery key** and choose **Connect this profile**.
   Until first setup finishes, the same signed-in browser can reuse the encrypted
   draft for up to a year if local storage is available. Replace the draft with
   a new key only if you’re resuming that unfinished first setup.
   **Signing back in to your Atmosphere account cannot recover a lost Sync key.**

3. **Check your sync.** Choose **Sync Now** in Firefox. Wait for the last
   sync time to update and check for errors. One device is enough for setup.

**Optional: test a transfer.** Enable bookmarks on two devices using the same
account. Create a bookmark on one, choose **Sync Now** there, then on the other.
Look for the bookmark on the second device. If it’s missing, keep the working
profile intact and check `about:sync-log` on desktop.

**“Account limit reached for this profile”** means Firefox remembers a different
Sync account, even after sign-out. Keep your recovery key. Choose **Create a new
profile** and repeat setup there, or follow the [desktop merge instructions](https://at-fire-sync.nickthesick.com/setup#profile-limit)
if both accounts are yours and you want to combine their data.

### Website sign-in

Choose [Log in](https://at-fire-sync.nickthesick.com/signin) to open **Overview**.
If you’re already signed in, choose [Dashboard](https://at-fire-sync.nickthesick.com/settings).
These options are always available:

- **Add a device** opens setup for your first or next Firefox device.
- **Synced devices** lists devices registered and authorized on this server.
  **Last sync** shows when Firefox last transferred records. Signing in or
  browsing the website doesn’t count. Pending sessions and unconfirmed
  registrations appear separately.
- **Storage** shows totals from your Space, even before you connect Firefox
  here. If totals are unavailable, let the page retry, then choose **Retry
  loading totals**. If prompted, **Sign in again** with the same account
  and approve Space access.

When **Devices in your Space** is available, its read-only list loads
automatically if this browser has your key. Otherwise, choose **Load devices**
and unlock when prompted. Your browser decrypts Firefox’s `clients` records. The timestamp
shows when the record last changed. It doesn’t confirm an active connection.

Choose [Devices](/devices) to search by device, browser, operating system,
tab title, URL or tab group. Click a device to see its synced
web tabs in window and tab order. Use **Search tabs** inside the list to
filter just that device. Press Escape to clear it. Pinned tabs are labeled. Links open
the current page in a new tab. Your browser skips remote icons and older
pages in each tab’s history. Devices shows tabs only when their ID matches a
saved client.

Open the **⋯** menu beside a device to rename or delete it.
**Rename** updates the encrypted `clients` record in
your Space. The browser may publish its own name again when it syncs. Some
mobile browsers only identify themselves in their default name, so a custom
name can hide that detail. **Delete** removes the saved device and its synced
tabs after confirmation. Tabs stay open in the browser. A connected browser
can publish the device and tabs again on its next sync.
To change the server registration or disconnect a
device, use **Synced devices** on the server where you connected it.

**Firefox connected!** means the server saw a transfer from the device you
just connected. Sync has started and may still be running. Keep Firefox open.

Use the sidebar on desktop or tap **Menu** on mobile. **Bookmarks**, **Zen Spaces**
and **History** appear when your Space contains the corresponding collections. Open
[Account](https://at-fire-sync.nickthesick.com/settings/account) for **Data**
and **Reset & deletion**. Once Firefox is linked to this server, **Security**
offers passkeys and recovery.

A secure HTTP-only cookie keeps you signed in across restarts. It renews on
account visits and expires after a year of inactivity. On shared computers,
select your handle or **Profile** and choose **Sign out**. Firefox devices stay connected.

### Unlock Sync data in your browser

Connecting Firefox saves an encrypted copy of your recovery key in this browser.
While you’re signed in, you can reopen your data after a reload or restart.
On a new browser, after locking, or if you previously paused access, open the
page you want and continue with a passkey or paste or upload your recovery key.
After verification the browser saves the key, even before you connect Firefox
if this server can verify your existing Space.
Signing in again to the same account can preserve access if the previous session is still valid.
If an older tab reports that your sign-in changed, reload it.

**Use this only on a private device.** A trusted browser stores your recovery
key encrypted with a non-extractable device key. It can also cache encrypted
bookmarks, Zen records, history and Firefox’s encrypted key bundle. Opening
**Overview** doesn’t preload these collections. Anyone using your signed-in
browser or a script running on this site’s origin could use the saved key to
read your data.

You still need to be online. Once the server checks your website session,
Bookmarks and Zen Spaces can show a **read-only preview** from this browser
while the site checks your Space in the background. You may briefly see old
or deleted records, even after someone revokes Space access remotely.
The preview disappears if verification fails or takes longer than 12 seconds.
The check can continue after the preview disappears. You can edit only after
it succeeds.

On return visits, Bookmarks, Zen Spaces and History check for changes and
reuse unchanged records when possible. History waits for that check before
showing saved visits. Without a usable cache, the site loads from your Space.
The collection inspector always uses live data. If your browser can’t save
the key, access lasts only in the current view and you’ll need your key or
passkey again after reloading.

- Open the account menu and choose **Lock Sync data** to remove the saved key
  and library cache from this browser. You stay signed in and Firefox keeps
  syncing. If removal fails, retry or clear this site’s data in your browser.
- The site stops reusing the saved key if you sign out, switch accounts,
  reset Sync or replace the link, or if your session expires or is revoked.
  Remote revocation can’t wipe a device. Keep your own backup.

**Pairing and recovery have a separate 15-minute window.** After connecting
Firefox or manually unlocking [Pair](https://at-fire-sync.nickthesick.com/pair),
you can reuse an encrypted local copy in the same browser to pair a phone,
download the key or add a passkey. Locking Sync data, signing out, signing in again or resetting
Sync ends this access. Saving the key for browsing doesn’t extend it. **The recovery key itself
does not expire.**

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

Keep working devices signed in. Open [Passkeys & recovery](https://at-fire-sync.nickthesick.com/settings/recovery)
→ **Recovery key options**. Choose a downloaded `.txt` file and select
**Check key locally**. A passkey or the 15-minute pairing and recovery window may also let you choose
**Show recovery key**.

If recovery fails, back up your local copies first. Stop any other server using this
Firefox Space. Choose **Account → Reset & deletion → Reset Sync** or **Forgot
your recovery key?** during Firefox sign-in. Sign in again with the same Atmosphere account, then type `DELETE`
to confirm. This permanently deletes the Firefox Sync snapshot collection’s
records and disconnects every device and browser session on this server.
It does not erase local copies or other AT collections.

If interrupted, return to the reset page and retry. Sync stays blocked once
deletion starts until the server verifies the collection is empty. Generate
and save a new key, then reconnect each device with it.

To leave this server, choose **Delete AT Fire Sync account** instead. This
removes your account from the server and keeps your Space snapshots and passkey
backups unless you also choose to erase them. Your Atmosphere account stays intact.

### Pair a phone or disconnect a device

To try [QR pairing](https://at-fire-sync.nickthesick.com/pair), configure the
same origin on the phone first. On the computer, sign in at `/pair`
and enter the saved key if prompted. Each code lasts up to two minutes and
refreshes automatically with 20 seconds left while your key is unlocked.
Choose the QR scanner on Firefox’s sign-in screen (**Ready to Scan** on iOS).
Scan the code, compare the numbers on both screens, approve on the
computer and finish on the phone. Use manual sign-in if scanning fails.

In Account settings, choose [Manage devices](https://at-fire-sync.nickthesick.com/settings/clients)
under **Device access**. Open a device’s options to rename or disconnect it.
Disconnecting immediately blocks further Sync requests, even with an existing
token. It doesn’t erase a device’s local data or change its account server.

### Switch back to Mozilla

On desktop, follow the [step-by-step guide](https://at-fire-sync.nickthesick.com/setup/mozilla)
if you want to use Mozilla Sync again or Firefox’s built-in VPN opens AT Fire Sync.
Keep your recovery key, sync now and sign out **in Firefox** without deleting local data.
In `about:config`, reset `identity.fxaccounts.autoconfig.uri` and check the six
server addresses listed in the guide. Firefox saves them separately, so a restart
alone can leave sign-in pointing to AT Fire Sync.

Restart Firefox and check that sign-in opens `accounts.firefox.com`. Enabling
Mozilla Sync can merge local data with your Mozilla account. Use a separate
profile to keep them apart. Switching servers leaves your Space intact.

### Manage bookmarks

Open [Bookmarks](https://at-fire-sync.nickthesick.com/bookmarks).
The **Folders** view shows the top-level
folders Firefox has synced: **Bookmarks Toolbar**, **Bookmarks Menu**, **Other Bookmarks** and
**Mobile Bookmarks**. Use **Folder tree**
to expand individual folders and jump to a subfolder.
Choose a folder name to see items in Firefox order, or use **All bookmarks**
or **Recently added**. Search runs locally. Use **Refresh** to pick up
changes from other devices.

Use **+ New** or the actions in an empty folder to add a bookmark or folder,
or **•••** beside an item to edit, move, reorder or delete it. Only empty
folders can be deleted. Open a folder and use **•••** beside its name to
rename, move or delete it. Firefox’s four built-in folders can’t be deleted.
Choose **Hide folder in this tab** on an empty one. To restore it, choose
**Show hidden folders** under **Folder tree**.
Changes to bookmarks go to your Space and reach Firefox on sync.
Changes appear immediately. You can keep browsing while **Saving…** is
visible. If a save is unconfirmed, refresh and check the folder before trying again.
If some records can’t be decrypted, you can still browse the readable items.
Editing stays off until a refresh loads the complete library.

JavaScript bookmarks are labeled **Bookmarklet**. You can view and copy the
code, but the manager never runs it or offers it for sharing.

Choose **••• → Share** on a bookmark or Zen tab, or **Share tab** beside
an open tab in Devices. Review or edit the URL before opening Bluesky,
Semble or Kipclip. Opening the destination sends it the URL, including any
query parameters, even if you don’t finish the post or save there.

Try [sample bookmarks and Zen Spaces](https://at-fire-sync.nickthesick.com/bookmarks?demo)
without signing in. The demo resets on reload.

If unlocking fails, check **Account → Identity** to confirm you’re signed in to the right account.
A key mismatch applies to that account’s current Sync data. If the message
instead says the Space or its snapshot is missing or unreadable, keep your
key and any working Firefox profile. **Don’t reset Sync to fix a read error.**
When asking for help, share the error message without the recovery key.

### Zen Spaces

Open [Zen Spaces](https://at-fire-sync.nickthesick.com/zen) directly. If no
spaces appear, connect Zen to the same server and account, enable **Spaces**
in Sync settings, create a space if needed and choose **Sync Now**. Try again
on the website. Zen’s `spaces` collection is separate from Firefox bookmarks.

Choose a space to see its Essentials, pinned folders and tabs. Search filters
the current space. **Refresh** picks up the latest sync; your devices apply
changes when they sync.

Use the bookmark icon on a web tab to save it to a Firefox folder. From a
bookmark, choose **••• → Send to Zen** to pin it in a space or folder.
Both keep the original by default. To move instead, check the removal option.
Saving and removing are separate sync writes. If the second fails, check both
places before retrying.

Use **•••** on a tab to move it to another space or folder, or close it on
synced devices. Moving into a folder pins the tab. Shared Essentials, split
panes and live-folder tabs can be bookmarked but are managed in Zen.

### History

Open [History](https://at-fire-sync.nickthesick.com/history) to browse synced
visits by local date, newest first. Search for words in a title or URL, choose
a date, or select the site beside a visit to see only that host. Turn on
**Hide repeats** to see just the latest matching visit to each URL. Select a
page title to reopen it in a new tab.

Search runs in this browser and includes older visits as they load. Firefox
may keep more history on your device than it syncs. This view is read-only;
the raw history records remain available under **Account → Data**.

### Passwords

Open [Passwords](https://at-fire-sync.nickthesick.com/passwords) and unlock your
synced logins. Search by site or username, or sort by last use or password change.
Select a login to copy a username or password. **Show** reveals the password for
up to 30 seconds. Copied passwords can remain in your clipboard history.

Choose **Edit** to update the saved username or password. Leave the new password
blank to keep the current one. Saving updates Firefox Sync only. To change the
password on the website, use that site’s account settings.

### Inspect other collections

Under [Account → Data](https://at-fire-sync.nickthesick.com/settings/account#data),
choose **Inspect records** for a collection without a dedicated view. The JSON browser
at `/settings/collections/:collection` lists records by ID. Unlock and select a
record to read it. The inspector hides encryption keys. Protected collections
such as passwords are read-only and can still reveal sensitive data.

The editor can only replace an existing record. Keep its `id` unchanged.
It blocks deletion, duplicate fields, numbers that would lose precision and
excessively large or deeply nested JSON. It also checks fields for `history`,
`tabs` and `forms`.

Choose **Review changes** and compare the original and proposed JSON. For
custom Sync engines, check the box each time to confirm you’ve verified the
fields and values yourself. The inspector doesn’t know their schema.
**Confirm save** replaces the record in your Space. Incorrect data can break
Sync on your devices. If a save is unconfirmed, reload and check before retrying.

## Trust model

**Choose the server as carefully as you choose software that handles your
passwords.** The operator supplies the page that creates or unlocks your
recovery key. A compromised server could change that page to capture the key,
even though Firefox encrypts sensitive records before uploading them.
Check the origin before entering a key or approving a pairing request.

Your Atmosphere account authorizes access to stored records. It doesn’t supply the
key to read encrypted content. Someone with access to your Atmosphere account could
still authorize a destructive reset. Protect the account and keep a separate
backup of your Firefox data. A recovery key can’t restore deleted records.

Anyone with access to an unlocked Firefox profile may be able to read local
data. Disconnect a lost device from [Overview](https://at-fire-sync.nickthesick.com/settings)
on your server to block future Sync requests. This can’t erase earlier downloads.

### Where your data goes

- **Identity:** AT OAuth verifies your account. The server links your stable
  account identifier (DID) to a key fingerprint, so changing your handle doesn’t
  create a new Sync account. Handle suggestions send typed prefixes to
  Bluesky’s `public.api.bsky.app` and load avatars from `cdn.bsky.app`.
  You can submit a full handle even when suggestions are unavailable.
- **Signed-in profile:** The server checks every workspace account’s DID with
  `public.api.bsky.app` for a public Bluesky profile and fetches any matching
  avatar thumbnail from `cdn.bsky.app`. It forwards no browser cookies or
  referrers. Your handle comes from your verified AT identity. The encrypted
  avatar cache lasts 15 minutes (one minute for failed lookups) and clears on account deletion.
- **Keys:** The sign-in page generates or reads the recovery key in your browser
  and encrypts the Sync key for Firefox’s temporary public key. The personal
  Space policy controls access but doesn’t itself encrypt data. The Sync server
  and your personal data server (PDS) can see collection names, record IDs
  and timestamps. If you add a passkey, its name and credential ID are stored
  alongside the encrypted backup. Choose a name you’re comfortable sharing.
- **Storage:** Each request checks the Space policy, generation and current revision.
  Format 3 stores collection counts and page references in the head, so a change
  check doesn’t fetch your history or bookmarks. Recent reads can skip older pages.
  A bounded memory cache reuses verified content. Writes publish a new manifest
  under a revision guard. Retired chunks are reclaimed after or during publication.
  Interrupted uploads can leave orphans. Revision guards remain to reject stale writers.
  If the server can’t read the format, it stops without overwriting the Space.
  Check your local data and back it up before considering a [reset](#lost-your-recovery-key).
- **Usage:** **Overview** and **Account → Data** read totals from your Space,
  even on a [new server](portability.md) before you connect Firefox. This
  read-only check needs no recovery key. Unavailable totals don’t mean your
  Space is empty. The payload sizes exclude
  expired records, chunk encoding and provider overhead.
  Successful traffic doesn’t prove the receiving browser decrypted a particular item.
- **Send Tab:** Compatible devices can enqueue and poll commands. Messages are
  retained for up to 28 days, at most 256 per device. No push wakeups are sent.
- **Server state:** SQLite or PostgreSQL holds OAuth grants, device registrations, account
  links and pending batches. A copy of the Space alone won’t restore a running
  installation. Server backups don’t replace your personal recovery key either.

## Compatibility and limits

These are observed results, not minimum versions. To verify a transfer, look
for the item on the receiving device. A successful sign-in or a timestamp on
Overview alone doesn’t show that Firefox decrypted it.

| Client or feature                                             | Evidence                                                                                                                                                                                        | Still to verify                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [Desktop](https://at-fire-sync.nickthesick.com/setup)         | The Firefox ESR test transfers bookmarks, history, a saved login and an open tab between two profiles using an in-memory Space. An earlier prototype transferred a bookmark through a live PDS. | Repeat the desktop transfer on the current deployment with a live PDS. |
| [iPhone](https://at-fire-sync.nickthesick.com/setup/ios)      | A user confirmed two-way sync with desktop.                                                                                                                                                     | Edits and deletions after restart and token renewal.                   |
| [iPad](https://at-fire-sync.nickthesick.com/setup/ios)        | The guide uses the iPhone setup steps.                                                                                                                                                          | Confirm settings and transfer on an iPad.                              |
| [Android](https://at-fire-sync.nickthesick.com/setup/android) | Firefox 162 on an Android 17 emulator completed native sign-in and synced to a live personal Space.                                                                                             | Physical device sign-in and two-way bookmark transfer.                 |
| QR pairing                                                    | Automated tests simulate mobile pairing.                                                                                                                                                        | Scan, approve and sync on physical iOS and Android devices.            |
| Send Tab                                                      | The server queues commands for polling.                                                                                                                                                         | Delivery between physical devices, including after time offline.       |

See the [verification plan](../ROADMAP.md#compatibility-and-recovery) to help
test a client. Use a disposable account and fresh profiles.

Keep a separate backup of your data. Your AT provider sets your Space’s storage
allowance. AT Fire Sync limits individual records and uploads, not the size of
your whole profile.
