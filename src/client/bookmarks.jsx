/** @jsxImportSource hono/jsx/dom */
import { flushSync, render, useEffect, useState } from 'hono/jsx/dom'
import { post } from './form.js'
import { BackupInput, useBackup } from './key-file.jsx'
import { supported } from './passkey.js'
import { LibraryTitle } from './library-art.jsx'
import { createSession } from './library/session.js'
import { Library } from './library.jsx'

function Entry({ did, backup, state, session }) {
  const [passkey, setPasskey] = useState()
  useEffect(() => {
    Promise.all([supported(), post('/passkey/load', {})])
      .then(([available, account]) => {
        if (available && account.did === did && account.entries.length) setPasskey(account)
      })
      .catch(() => {})
  }, [])
  function open(account) {
    if (account) backup.clear()
    void session.open(account ? '' : backup.take(), account)
  }
  const disabled = !!(state.opening || state.busy || state.ready)
  return (
    <div id="entry" hidden={!!(state.busy || state.ready)} inert={disabled}>
      <LibraryTitle />
      <p>Unlock your Firefox bookmarks for 15 minutes in this tab.</p>
      <p class="library-account">
        <strong>Account</strong>
        <bdi>{did}</bdi>
      </p>
      <button id="passkey" hidden={!passkey} onClick={() => open(passkey)}>
        Unlock with passkey
      </button>
      <BackupInput
        backup={backup}
        label="Recovery key"
        placeholder="Paste your recovery key"
        disabled={disabled}
        onSubmit={open}
      />
      <button id="unlock" onClick={() => open()}>
        Unlock bookmarks
      </button>
    </div>
  )
}

function Bookmarks({ account }) {
  const backup = useBackup()
  const [view, setView] = useState({ state: {} })
  // Commit before focus, scroll, and native dialog operations, including pagehide cleanup.
  const [session] = useState(() => createSession(account, (next) => flushSync(() => setView(next))))
  function lock(message) {
    backup.clear()
    session.lock(message)
  }
  useEffect(() => {
    const hide = () => lock()
    if (account.did) addEventListener('pagehide', hide)
    else void session.demo()
    return () => {
      removeEventListener('pagehide', hide)
      session.dispose()
    }
  }, [])
  return (
    <>
      {account.did && (
        <Entry did={account.did} backup={backup} state={view.state} session={session} />
      )}
      <Library
        {...view}
        account={account}
        lock={() => {
          lock('Bookmarks locked. You’re still signed in.')
          document.querySelector('#entry button:not([hidden]), #backup').focus()
        }}
      />
    </>
  )
}
const root = document.getElementById('library')
document.title = 'Bookmarks · AT Fire Sync'
render(<Bookmarks account={root.dataset} />, root)
