# Connect Firefox to AT Fire Sync

You need an Atmosphere account whose PDS supports personal Spaces. Use the hosted
server below or substitute your own HTTPS origin, without a trailing slash:

```text
https://at-fire-sync.nickthesick.com
```

1. **Point Firefox at AT Fire Sync.**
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
2. **Start sign-in in Firefox.** On desktop, choose **Settings → Sync → Sign in to sync**.
   On iOS, choose **Settings → Sync and Save Data → Use Email Instead**.
   On Android, choose **⋮ → Sign in**. Check that `/signin` opens
   on your server. Enter your handle, then approve Space access on your provider’s site.
3. **Save your recovery key.** Your browser generates it automatically. Save
   your handle as the username and the key as the password for this site.
   If your manager doesn’t offer to save it, copy it manually or download it
   and keep the file private. Choose the downloaded `.txt` file on the same
   page to check it. The file stays on your device and is unencrypted.
   Check **I’ve saved my recovery key** and choose **Connect this profile**.
   Until setup finishes, the same signed-in browser can reuse the encrypted
   draft for up to a year if local storage is available. If you see a new key, save it instead.
   On subsequent devices, use the same server and Atmosphere account, then unlock with a passkey or your saved key.
   **Signing back in to your Atmosphere account cannot recover a lost Sync key.**
4. **Check the transfer.** Enable bookmarks on both devices, create a bookmark
   on one and select **Sync Now** on both. Look for it on the second device.
   If it’s missing, keep the working profile intact and check `about:sync-log`
   on desktop.

**“Account limit reached for this profile”** means Firefox remembers a different
Sync account, even after sign-out. Keep your recovery key. Choose **Create a new
profile** and repeat setup there, or follow the [desktop merge instructions](https://at-fire-sync.nickthesick.com/setup#profile-limit)
if both accounts are yours and you want to combine their data.

### Website sign-in and temporary unlock

Open [Account & devices](https://at-fire-sync.nickthesick.com/settings),
[Bookmarks](https://at-fire-sync.nickthesick.com/bookmarks) or
[Pair](https://at-fire-sync.nickthesick.com/pair) directly. If prompted, sign in
at `/signin` to return to that page. Signing out of the website leaves Firefox
devices connected.

The website keeps you signed in across restarts with a secure HTTP-only cookie
that renews on account visits and expires after a year of inactivity. Sign out
on shared computers. Separately, the browser keeps one AES-GCM encrypted
copy in local storage. Open [/pair](https://at-fire-sync.nickthesick.com/pair)
in the same browser to pair a mobile device without retyping the key. You can
also download it again or add a passkey from Account → Passkeys & recovery.
**The recovery key itself does not expire.** The temporary unlock is specific to the session, account and Sync generation and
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

Keep working devices signed in. Open [Passkeys & recovery](https://at-fire-sync.nickthesick.com/settings/recovery)
→ **Recovery key options**. Choose a downloaded `.txt` file and select
**Check key locally**. A passkey or a recent unlock may also let you choose
**Show recovery key**.

If recovery fails, back up your local copies first. Stop any other server using this
Firefox Space. From Firefox sign-in or account settings, choose **Forgot your
recovery key?**, sign in again with the same Atmosphere account, then type `DELETE`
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
Choose the QR scanner on Firefox’s sign-in screen (**Ready to Scan** on iOS).
Scan the code, compare the numbers on both screens, approve on the
computer and finish on the phone. Use manual sign-in if scanning fails.

At `/settings/clients`, you can rename or disconnect devices. Disconnecting
blocks further authenticated Sync requests immediately, even with an existing token.
Disconnecting doesn’t erase a device’s local data. To return to Firefox defaults,
sign out in Firefox and reset the custom account setting.

### Manage bookmarks

The web library covers Firefox bookmarks and [Zen live tabs](#live-tabs-from-zen).
Use Firefox itself to view synced passwords, history and Firefox tabs.

Open [Bookmarks](https://at-fire-sync.nickthesick.com/bookmarks) with the AT account
you use for Sync. Unlock with your passkey or recovery key. Your browser decrypts the bookmarks
and searches locally. Use **Refresh** to pick up changes from other devices.
Select the folder beside a bookmark to see it in Firefox order. Use the
path above the folder name to go up a level. On a phone, tap **Folders**
at the bottom to browse the folder tree.
Use **+ New** or the actions in an empty folder to add a bookmark or folder,
or **•••** beside an item to edit, move, reorder or delete it. Only empty
folders can be deleted. Open a folder and use **•••** beside its name to
rename, move or delete it. Firefox’s four built-in folders can’t be deleted.
Hide an empty one from the sidebar in this tab, then choose **Show hidden
folders** to restore it. Changes to bookmarks go to your Space and reach Firefox on sync.
Changes appear immediately. You can keep browsing while **Saving…** is
visible. If a save is unconfirmed, refresh and check the folder before trying again.
If some records can’t be decrypted, you can still browse the readable items.
Editing stays off until a refresh loads the complete library.

JavaScript bookmarks are labeled **Bookmarklet**. You can view and copy the
code, but the manager never runs it or offers it for sharing.

Choose **••• → Share** to review or edit the URL before opening Bluesky,
Semble or Kipclip. Opening the destination sends it the URL, including any
query parameters, even if you don’t finish the post or save there.
**Lock** clears the library from the tab, as does the 15-minute timeout.
Locking leaves you signed in. Sign out on shared devices.
Try the [sample library](https://at-fire-sync.nickthesick.com/bookmarks?demo) without signing in. It resets on reload.

If unlocking fails, check the account shown above the recovery key field.
A key mismatch applies to that account’s current Sync data. If the message
instead says the Space or its snapshot is missing or unreadable, keep your
key and any working Firefox profile. **Don’t reset Sync to fix a read error.**
When asking for help, share the error message without the recovery key.

### Live tabs from Zen

If Zen has synced its `spaces` collection, **Live tabs** appears in Bookmarks.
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
data. Disconnect a lost device from [Devices](https://at-fire-sync.nickthesick.com/settings/clients)
on your server to block future Sync requests. This can’t erase earlier downloads.

### Where your data goes

- **Identity:** AT OAuth verifies your account. The server links your stable
  account identifier (DID) to a key fingerprint, so changing your handle doesn’t
  create a new Sync account. Handle suggestions send typed prefixes to
  Bluesky’s `public.api.bsky.app` and load avatars from `cdn.bsky.app`.
  You can submit a full handle even when suggestions are unavailable.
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
- **Dashboard:** `/settings` shows the last successful and failed Sync requests,
  plus record counts and payload sizes by collection. The sizes exclude
  expired records, chunk encoding and provider overhead.
  Successful traffic doesn’t prove the receiving browser decrypted a particular item.
- **Send Tab:** Compatible devices can enqueue and poll commands. Messages are
  retained for up to 28 days, at most 256 per device. No push wakeups are sent.
- **Server state:** SQLite or PostgreSQL holds OAuth grants, device registrations, account
  links and pending batches. A copy of the Space alone won’t restore a running
  installation. Server backups don’t replace your personal recovery key either.

## Compatibility and limits

These are observed results, not minimum versions. To verify a transfer, look
for the item on the receiving device. A successful sign-in or dashboard
timestamp alone doesn’t show that Firefox decrypted it.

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
