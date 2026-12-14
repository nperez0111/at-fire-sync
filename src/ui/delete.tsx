export function deletePage(did: string, csrf: string, pending: boolean, erase?: boolean) {
  const confirming = erase !== undefined
  return String(
    <section class="sheet deletion">
      <a href="/settings">← Account &amp; devices</a>
      <h1>{confirming ? 'Confirm account deletion' : 'Delete AT Fire Sync account'}</h1>
      <code>{did}</code>
      {pending && (
        <p role="alert">
          Space deletion is incomplete. Some records may already be gone. Your devices are
          disconnected and Sync is blocked until you finish erasing the data.
        </p>
      )}
      <p>
        This permanently removes your settings, sign-in permissions and device history from this
        server. All browsers and Firefox devices will be signed out of AT Fire Sync.
      </p>
      <p>
        Your Atmosphere account, other AT collections and local copies on your devices are kept.
      </p>
      <form method="post" action={confirming ? '/settings/delete' : '/settings/delete/login'}>
        <input type="hidden" name="csrf" value={csrf} />
        <div class="space-choice">
          {confirming || pending ? (
            <strong>
              {erase || pending
                ? 'Also erase Firefox Sync data from my AT Space'
                : 'Keep Firefox Sync data in my AT Space'}
            </strong>
          ) : (
            <label>
              <input type="checkbox" name="space" value="erase" autocomplete="off" />
              Also erase Firefox Sync data from my AT Space
            </label>
          )}
          {pending && !confirming && <input type="hidden" name="space" value="erase" />}
          {erase !== false && (
            <p>
              Erasing removes all encrypted snapshots, including bookmarks, passwords, history, tabs
              and passkey backups. Back up your devices and stop other Sync servers first.
            </p>
          )}
          {!erase && !pending && (
            <p>
              {confirming
                ? 'Your snapshots and passkey backups will stay with your AT provider.'
                : 'Leave unchecked to keep your snapshots and passkey backups.'}{' '}
              Save your recovery key so you can reconnect later.
            </p>
          )}
        </div>
        {confirming ? (
          <>
            <label for="confirm">Type DELETE to confirm. This cannot be undone.</label>
            <input id="confirm" name="confirm" required pattern="DELETE" autocomplete="off" />
            <button class="pill primary destructive">
              {erase ? 'Delete account and erase Sync data' : 'Delete account only'}
            </button>
            <button name="cancel" value="yes" formnovalidate>
              Cancel
            </button>
          </>
        ) : (
          <>
            <p>
              Sign in again with the same Atmosphere account. You’ll review your choice before
              deleting.
            </p>
            <button class="pill primary">Sign in again to continue</button>
            <a href="/settings">Cancel</a>
          </>
        )}
      </form>
    </section>,
  )
}

export function deletedPage(erased: boolean) {
  return String(
    <section class="sheet">
      <h1>AT Fire Sync account deleted</h1>
      <p>
        All devices are disconnected. Your Atmosphere account and local Firefox data are unchanged.
      </p>
      <p>
        {erased
          ? 'Your Firefox Sync snapshots and passkey backups were erased from your AT Space.'
          : 'Your Firefox Sync snapshots and passkey backups were left in your AT Space.'}
      </p>
      <p>You can also remove AT Fire Sync from connected apps at your AT provider.</p>
      <a href="/">Return home</a>
    </section>,
  )
}
