/** @jsxImportSource hono/jsx/dom */
import { useEffect, useLayoutEffect, useRef, useState } from 'hono/jsx/dom'
import { post, saveKey } from './form.js'
import { derive, encode, text } from './keys.js'
import { register, supported, unlock, wrap } from './passkey.js'
import { recalled } from './session.js'

const digest = async (value) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

export async function validateKey(value, checksum) {
  const match = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!match)
    throw Error('Paste the full recovery key, including the numbers and dash at the start.')
  const { kid, proof } = await derive(match)
  if ((await digest(`${kid}:${await digest(proof)}`)) !== checksum)
    throw Error(
      'This key doesn’t match. Keep your connected devices signed in while you look for the original key.',
    )
  return { kid, proof }
}

function message(error) {
  if (error.name === 'NotAllowedError') return 'Passkey unavailable or cancelled. Try again.'
  if (error.name === 'InvalidStateError')
    return 'This passkey is already registered. Choose another.'
  if (error instanceof TypeError)
    return 'Couldn’t complete the request. Check your connection and try again.'
  return error.message
}

function Editor({ change, account, validate, sessionValue, close, save }) {
  const { action, entry, cached, manual, last } = change
  const { did, entries } = account
  const removing = action === 'Remove'
  const editor = useRef(null)
  const name = useRef(null)
  const auth = useRef(null)
  const details = useRef(null)
  const submit = useRef(null)
  const pending = useRef({})
  const inputTimer = useRef()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [step, setStep] = useState('verify')

  function clear() {
    clearTimeout(inputTimer.current)
    clearTimeout(pending.current?.timer)
    if (pending.current) pending.current.value = ''
    pending.current = null
    auth.current.value = ''
    editor.current.close()
  }

  function cancel() {
    clear()
    close()
  }

  useLayoutEffect(() => {
    name.current.value = entry?.name ?? ''
    details.current.open = manual
    editor.current.showModal()
    if (removing && manual) auth.current.focus()
    else if (removing) submit.current.focus()
    else name.current.select()
    addEventListener('pagehide', cancel)
    return () => {
      removeEventListener('pagehide', cancel)
      if (pending.current) clear()
    }
  }, [])

  async function prepare(current) {
    const label = name.current.value.trim()
    if (!removing) {
      if (!label || label.length > 48 || /[\p{Cc}\p{Cf}]/u.test(label))
        throw Error('Enter a name with 1 to 48 visible characters.')
      if (
        entries.some((other) => other !== entry && other.name.toLowerCase() === label.toLowerCase())
      )
        throw Error('That name is already in use. Choose another.')
    }

    // Each credential prompt must start directly from its own submit gesture.
    if (step === 'confirm') {
      const envelope = await wrap(did, current.registration, current.value)
      return { did, ...current.binding, name: label, envelope }
    }
    if (step === 'create') {
      const registration = await register(did, entries)
      if (!pending.current) return
      current.registration = registration
      setStep('confirm')
      setFeedback('Use the new passkey to finish saving your backup.')
      return
    }

    const input = details.current.open ? auth.current.value.trim() : ''
    auth.current.value = ''
    const value = cached ? await sessionValue() : input || (manual ? '' : await unlock(account))
    const binding = await validate(value)
    if (!pending.current) return
    if (action === 'Rename') return { did, ...binding, id: entry.envelope.id, name: label }
    if (removing) {
      if (
        !confirm(
          last
            ? 'Remove your last passkey backup? You’ll need your saved recovery key to connect another device.'
            : `Remove the encrypted backup for “${entry.name}”?`,
        )
      )
        return
      return { did, ...binding, id: entry.envelope.id, confirmLast: last }
    }

    current.binding = binding
    current.value = value
    current.timer = setTimeout(() => {
      clear()
      close('For your security, the change expired. Please start again.')
    }, 120000)
    setStep('create')
    setFeedback('Key verified. Choose where to store your new passkey.')
  }

  async function commit(event) {
    event.preventDefault()
    const current = pending.current
    if (!current || busy) return
    setBusy(true)
    setFeedback('')
    try {
      const data = await prepare(current)
      if (!data || !pending.current) return
      clear()
      void save(action, data)
    } catch (error) {
      if (pending.current) setFeedback(message(error))
    } finally {
      if (pending.current) setBusy(false)
    }
  }

  return (
    <dialog ref={editor} id="passkey-editor" aria-labelledby="editor-title" onCancel={cancel}>
      <h2 id="editor-title">{entry ? `${action} “${entry.name}”` : 'Add passkey'}</h2>
      <p id="editor-info">
        {last &&
          'This is your last passkey. Re-enter your saved recovery key to keep access to Sync. '}
        {removing
          ? 'Removing the encrypted backup won’t delete the passkey from your password manager.'
          : action === 'Add'
            ? 'Choose a unique name. You’ll create a passkey, then use it to encrypt a copy of your recovery key.'
            : 'Only the name shown on this site will change.'}
      </p>
      <form id="passkey-form" autocomplete="off" onSubmit={commit}>
        <fieldset id="editor-fields" disabled={busy}>
          <div id="name-field" hidden={removing}>
            <label for="passkey-name">Passkey name</label>
            <input
              ref={name}
              id="passkey-name"
              placeholder="e.g. Personal laptop"
              maxlength={48}
              readOnly={step !== 'verify'}
            />
          </div>
          <details ref={details} id="auth-field" hidden={cached || step !== 'verify'}>
            <summary hidden={manual}>Use a recovery key instead</summary>
            <label for="passkey-key">Recovery key</label>
            <input
              ref={auth}
              id="passkey-key"
              type="password"
              autocomplete="off"
              spellcheck="false"
              autocapitalize="off"
              onInput={() => {
                clearTimeout(inputTimer.current)
                inputTimer.current = setTimeout(() => {
                  auth.current.value = ''
                }, 120000)
              }}
            />
          </details>
          <p id="editor-result" role="status">
            {feedback}
          </p>
          <button ref={submit} type="submit" id="save-passkey" class={removing ? 'danger' : ''}>
            {removing
              ? 'Remove backup'
              : action === 'Rename'
                ? 'Save name'
                : step === 'verify'
                  ? 'Continue'
                  : step === 'create'
                    ? 'Create passkey'
                    : 'Confirm passkey and save'}
          </button>
          <button type="button" id="cancel-passkey" onClick={cancel}>
            Cancel
          </button>
        </fieldset>
      </form>
    </dialog>
  )
}

export function PasskeyPanel({ validate, clearBackup, children }) {
  const [loaded, setLoaded] = useState(null)
  const [remembered, setRemembered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [keyResult, setKeyResult] = useState('')
  const [visible, setVisible] = useState(false)
  const [change, setChange] = useState(null)
  const key = useRef(null)
  const expiry = useRef()
  const generation = useRef(0)
  const { account, available } = loaded || {}
  const count = account?.entries.length ?? 0

  function hideKey() {
    clearTimeout(expiry.current)
    key.current.textContent = ''
    setVisible(false)
  }

  useEffect(() => {
    void refresh()
    function leave() {
      generation.current++
      hideKey()
    }
    function visibility() {
      if (document.hidden) hideKey()
    }
    addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearTimeout(expiry.current)
      removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])

  async function refresh() {
    setLoaded(null)
    setRemembered(false)
    const passkeys = Promise.all([post('/passkey/load', {}), supported()]).catch(() => null)
    try {
      const value = await recalled()
      if (value) {
        await validate(value)
        setRemembered(true)
      }
    } catch {
      // An expired or mismatched cached key must not block passkey management.
    }
    const response = await passkeys
    setLoaded(
      response && Array.isArray(response[0]?.entries)
        ? { account: response[0], available: response[1] }
        : false,
    )
  }

  async function sessionValue() {
    const value = await recalled()
    if (!value) {
      setRemembered(false)
      throw Error('Your recovery key is locked again. Reload the page to see your options.')
    }
    return value
  }

  async function checkPasskey(entry) {
    hideKey()
    const current = generation.current
    const status = entry ? setResult : setKeyResult
    setBusy(true)
    status(entry || !remembered ? 'Waiting for your passkey…' : 'Opening your key…')
    try {
      const value =
        !entry && remembered
          ? await sessionValue()
          : await unlock(entry ? { did: account.did, envelope: entry.envelope } : account)
      await validate(value)
      await post('/passkey/check', {})
      status(entry ? `“${entry.name}” unlocks the correct Sync key.` : '')
      if (!entry && generation.current === current && !document.hidden) {
        key.current.textContent = value
        setVisible(true)
        expiry.current = setTimeout(hideKey, 60000)
      }
    } catch (error) {
      status(message(error))
    } finally {
      setBusy(false)
    }
  }

  function edit(action, entry) {
    hideKey()
    clearBackup()
    setResult('')
    const last = action === 'Remove' && count === 1
    const cached = action === 'Add' && remembered
    setChange({ action, entry, last, cached, manual: !cached && (last || !available || !count) })
  }

  async function save(action, data) {
    setChange(null)
    setBusy(true)
    setResult('Saving changes…')
    try {
      await post(`/passkey/${action === 'Add' ? 'save' : action.toLowerCase()}`, data)
      setResult(
        action === 'Add'
          ? 'Passkey saved. Test it before signing out.'
          : action === 'Rename'
            ? 'Passkey renamed.'
            : 'Encrypted backup removed.',
      )
    } catch (error) {
      setResult(`Couldn’t confirm the change. ${message(error)}`)
    }
    await refresh()
    setBusy(false)
  }

  let info = 'Checking your Space…'
  if (loaded === false) info = 'Couldn’t load your passkeys. Try again or sign in again.'
  if (account) {
    info = count
      ? `${count} of 10 saved for ${location.host}.`
      : 'No passkeys saved for this site yet.'
    if (count >= 10) info += ' Remove one to add another.'
    if (!available)
      info += ' Passkey encryption is unavailable in this browser. Use your saved recovery key.'
  }

  return (
    <>
      <section>
        <h2>Passkeys</h2>
        <p id="passkey-info" role="status">
          {info}
        </p>
        <fieldset id="passkey-controls" disabled={busy}>
          <ul id="passkey-list">
            {account?.entries.map((entry, index) => (
              <li key={entry.envelope.id}>
                <bdi>{entry.name}</bdi>
                {['Test', 'Rename', 'Remove'].map(
                  (action) =>
                    (action !== 'Test' || available) && (
                      <button
                        key={action}
                        type="button"
                        id={`${action.toLowerCase()}-passkey-${index}`}
                        aria-label={`${action} ${entry.name}`}
                        onClick={() =>
                          action === 'Test' ? checkPasskey(entry) : edit(action, entry)
                        }
                      >
                        {action}
                      </button>
                    ),
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            id="add-passkey"
            hidden={!available || count >= 10}
            onClick={() => edit('Add')}
          >
            Add passkey
          </button>
          <button type="button" id="retry-passkeys" hidden={loaded !== false} onClick={refresh}>
            Try again
          </button>
        </fieldset>
        <p id="passkey-result" role="status">
          {result}
        </p>
      </section>
      <details id="recovery-options">
        <summary>Recovery key options</summary>
        <div id="key-access" hidden={!remembered && (!available || !count)}>
          <p id="key-help">
            {remembered
              ? 'Your key stays unlocked for 15 minutes. Keep a separate copy somewhere private.'
              : 'Use a passkey to view or download your recovery key. Keep it private.'}
          </p>
          <button
            type="button"
            id="reveal-key"
            hidden={visible}
            disabled={busy}
            onClick={() => checkPasskey()}
          >
            Show recovery key
          </button>
          <div id="key-preview" hidden={!visible}>
            <code ref={key} id="revealed-key"></code>
            <p>Hidden automatically after 60 seconds. The downloaded file is not encrypted.</p>
            <button
              type="button"
              id="download-key"
              onClick={() => {
                if (key.current.textContent) saveKey(key.current.textContent)
              }}
            >
              Download key
            </button>
            <button type="button" id="hide-key" onClick={hideKey}>
              Hide key
            </button>
          </div>
          <p id="key-result" role="status">
            {keyResult}
          </p>
        </div>
        {children}
      </details>
      {change && (
        <Editor
          change={change}
          account={account}
          validate={validate}
          sessionValue={sessionValue}
          close={(notice = '') => {
            setChange(null)
            setResult(notice)
          }}
          save={save}
        />
      )}
    </>
  )
}
