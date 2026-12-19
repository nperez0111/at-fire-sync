/** @jsxImportSource hono/jsx/dom */
import { render, useEffect, useRef, useState } from 'hono/jsx/dom'
import { BackupInput, useBackup } from './key-file.jsx'
import { PasskeyPanel, validateKey } from './passkey-panel.jsx'

function Verification({ checksum }) {
  const backup = useBackup()
  const revision = useRef(0)
  const [checking, setChecking] = useState(false)
  const [verdict, setVerdict] = useState('')
  const validate = (value) => validateKey(value, checksum)

  function clear() {
    backup.clear()
    input()
  }

  function input() {
    revision.current++
    setVerdict('')
  }

  useEffect(() => {
    addEventListener('pagehide', clear)
    return () => {
      removeEventListener('pagehide', clear)
      revision.current++
    }
  }, [])

  async function verify() {
    if (checking) return
    const value = backup.take()
    input()
    const current = revision.current
    setChecking(true)
    try {
      await validate(value)
      if (current === revision.current) setVerdict('This recovery key matches your Sync account.')
    } catch (error) {
      if (current === revision.current) setVerdict(error.message)
    } finally {
      setChecking(false)
    }
  }

  return (
    <PasskeyPanel validate={validate} clearBackup={clear}>
      <p>Check that your saved key matches this account without sending it anywhere.</p>
      <BackupInput
        backup={backup}
        label="Saved recovery key"
        disabled={checking}
        onInput={input}
        onSubmit={verify}
      />
      <button type="button" id="verify" disabled={checking} onClick={verify}>
        Check key locally
      </button>
      <p role="status" id="verdict">
        {verdict}
      </p>
    </PasskeyPanel>
  )
}

const root = document.getElementById('verification')
render(<Verification checksum={root.dataset.checksum} />, root)
