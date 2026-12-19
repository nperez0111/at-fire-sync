/** @jsxImportSource hono/jsx/dom */
import { flushSync, render, useEffect, useState } from 'hono/jsx/dom'
import { BackupInput, useBackup } from './key-file.jsx'
import { createExplorer } from './records-session.js'

function Records({ account }) {
  const backup = useBackup()
  const [view, update] = useState({})
  const [explorer] = useState(() => createExplorer(account, update))
  const { names, name, busy, message, more, json } = view

  function open() {
    void explorer.open(backup.take())
  }

  function lock() {
    backup.clear()
    flushSync(() => explorer.lock())
  }

  useEffect(() => {
    addEventListener('pagehide', lock)
    return () => {
      removeEventListener('pagehide', lock)
      explorer.dispose()
    }
  }, [])

  return (
    <>
      <div id="entry" hidden={!!names}>
        <BackupInput
          backup={backup}
          label="Recovery key"
          disabled={busy || !!names}
          onSubmit={open}
        />
        <button id="unlock" disabled={busy} onClick={open}>
          Unlock records
        </button>
      </div>
      <div id="browser" hidden={!names}>
        <label for="collection">Collection </label>
        <select
          id="collection"
          value={name || ''}
          disabled={busy}
          onChange={(event) => explorer.show('first', event.currentTarget.value)}
        >
          <option value="">Choose a collection</option>
          {names?.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
        <button id="view-crypto" disabled={busy} onClick={() => explorer.show('first', 'crypto')}>
          View crypto
        </button>
        <button id="refresh" disabled={busy} onClick={() => explorer.show('refresh')}>
          Refresh
        </button>
        <button id="lock" onClick={lock}>
          Lock
        </button>
      </div>
      <p role="status" id="result">
        {message}
      </p>
      <button id="next" hidden={!more} disabled={busy} onClick={() => explorer.show('append')}>
        Load more
      </button>
      <pre id="json" hidden={!json}>
        {json}
      </pre>
    </>
  )
}

const root = document.getElementById('records')
render(<Records account={root.dataset} />, root)
