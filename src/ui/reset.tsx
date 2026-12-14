export function resetPage(did: string, csrf: string, confirm: boolean, pending: boolean) {
  return String(
    <section class="sheet">
      <h1>{confirm ? 'Permanently delete Firefox Sync data?' : 'Forgot your recovery key?'}</h1>
      <p>
        Atmosphere account: <code>{did}</code>
      </p>
      {pending && (
        <p role="alert">
          Reset is incomplete. Devices are disconnected and some data may already be gone. Check
          your provider’s Space permissions and retry. Sync is blocked until the reset finishes.
        </p>
      )}
      {!pending && (
        <p>
          Before you reset,{' '}
          <a href="/settings/recovery">check your downloaded key or use a passkey</a>. Try your
          password manager or a device where you recently signed in, too.
        </p>
      )}
      <p>
        This permanently deletes all Firefox Sync snapshots in your AT Space, including synced
        bookmarks, passwords, history and tabs, plus all passkey backups. It disconnects every
        device and browser session on this server. Other AT collections are kept.
      </p>
      <p>
        Back up your devices first. Local copies stay on your devices and can sync again when you
        reconnect. Stop any other Sync servers using this Space.
      </p>
      <form method="post" action={confirm ? '/reset' : '/reset/login'}>
        <input type="hidden" name="csrf" value={csrf} />
        {confirm ? (
          <>
            <label for="confirm">Type DELETE to confirm. This cannot be undone.</label>
            <input id="confirm" name="confirm" required pattern="DELETE" autocomplete="off" />
            <button class="pill primary">Delete Sync data and disconnect all devices</button>
          </>
        ) : (
          <>
            <p>
              Sign in again with this Atmosphere account. You’ll confirm deletion in the next step.
            </p>
            <button class="pill primary">Sign in again to reset Sync</button>
          </>
        )}
      </form>
      <a href={pending ? '/settings' : '/connect'}>Cancel</a>
    </section>,
  )
}
