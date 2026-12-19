/** @jsxImportSource hono/jsx/dom */
import { render, useLayoutEffect, useRef, useState } from 'hono/jsx/dom'
import { post, saveKey, lastSync, KeyMismatch } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { setupQR } from './pair.jsx'
import { remember, setupKey, recalled } from './session.js'
import { KeyFile } from './key-file.jsx'
import { supported, unlock } from './passkey.js'

export const newKey = () => Date.now() + '-' + encode(crypto.getRandomValues(new Uint8Array(64)))

export async function connectFirefox(value, onPrompt, signal) {
  const key = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!key) throw Error('Autofill or paste the full recovery key you saved for this account.')
  const { proof, kid, k } = await derive(key)
  signal.throwIfAborted()
  const { transaction, mobile, promptHandle, ...account } = await post('/begin', {})
  signal.throwIfAborted()
  // Only the desktop warning uses the handle. Login and Sync keep the stable DID-based identity.
  const prompt = promptHandle ? { ...account, email: promptHandle } : account
  if (!mobile) onPrompt(true)
  if (!(await firefox('can_link_account', prompt, mobile?.platform))?.ok)
    throw Error(
      mobile
        ? 'Firefox cancelled sign-in.'
        : 'Firefox didn’t link this profile. If you created a new profile, continue setup there.',
    )
  signal.throwIfAborted()
  if (!mobile) onPrompt(false)
  const flow = mobile || (await firefox('oauth_flow_begin', { scopes: [scope, 'profile'] }))
  const jwe = await encrypt(flow, kid, k)
  signal.throwIfAborted()
  const { sessionToken, code, wrappingKey } = await post('/finish', {
    transaction,
    proof,
    kid,
    challenge: flow.code_challenge,
    jwe,
  })
  signal.throwIfAborted()
  await remember(key[0], wrappingKey)
  signal.throwIfAborted()
  await deliver(account, sessionToken, code, flow.state, mobile?.platform)
  return !!mobile
}

async function watchSync(signal, report) {
  const deadline = Date.now() + 90000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    if (signal.aborted) return
    const latest = await lastSync()
    if (signal.aborted) return
    if (latest) {
      location.replace('/settings')
      return
    }
  }
  report(
    'Still waiting for your first sync. Choose Settings → Sync → Sync Now in Firefox, then check your account.',
  )
}

function Connect({ username, linked, reset, draftKey }) {
  const recovery = useRef(null)
  const generated = useRef()
  const lifetime = useRef()
  const copying = useRef()
  const submitting = useRef(false)
  const [backup, setBackup] = useState(null)
  const [local, setLocal] = useState(false)
  const [status, report] = useState('')
  const [phase, setPhase] = useState(linked ? 'ready' : 'loading')
  const [saved, setSaved] = useState(false)
  const [profileHelp, setProfileHelp] = useState(false)
  const [visible, setVisible] = useState(false)
  const [copyLabel, setCopyLabel] = useState('Copy key')
  const busy = phase === 'busy'
  const pending = phase === 'pending'
  const mismatch = phase === 'mismatch'

  function clear() {
    generated.current = undefined
    if (recovery.current) recovery.current.value = ''
    clearTimeout(copying.current)
  }

  useLayoutEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    const { signal } = controller
    function leave() {
      controller.abort()
      clear()
    }
    function restore(event) {
      if (event.persisted) location.reload()
    }
    addEventListener('pagehide', leave)
    addEventListener('pageshow', restore)
    if (linked) {
      void recalled().then((value) => {
        if (!signal.aborted && value) setLocal(true)
      })
      Promise.all([supported(), post('/passkey/load', {})])
        .then(([available, account]) => {
          if (!signal.aborted) setBackup(available && account.entries.length ? account : false)
        })
        .catch(() => {
          if (!signal.aborted) setBackup(false)
        })
    } else {
      void setupKey(draftKey, newKey).then(({ value, note }) => {
        if (signal.aborted) return
        generated.current = recovery.current.value = value
        report(note)
        setPhase('ready')
      })
    }
    return () => {
      leave()
      removeEventListener('pagehide', leave)
      removeEventListener('pageshow', restore)
    }
  }, [])

  // Password managers may replace a new-password field even without firing input.
  function checkGenerated() {
    if (linked) return true
    if (!generated.current) return false
    if (recovery.current.value === generated.current) return true
    recovery.current.value = generated.current
    setSaved(false)
    report('Save this key exactly as shown. A different password won’t work.')
    return false
  }

  async function copy() {
    const field = recovery.current
    if (!checkGenerated() || !field.value.trim()) return field.focus()
    try {
      await navigator.clipboard.writeText(field.value.trim())
      setCopyLabel('Copied ✓')
    } catch {
      field.focus()
      field.select()
      setCopyLabel('Copy selected text')
    }
    clearTimeout(copying.current)
    copying.current = setTimeout(() => setCopyLabel('Copy key'), 2500)
  }

  async function submit(method) {
    const { signal } = lifetime.current
    if (signal.aborted || submitting.current || !checkGenerated() || (!linked && !saved)) return
    submitting.current = true
    setPhase('busy')
    setProfileHelp(false)
    report('')
    try {
      const value =
        method === 'local'
          ? await recalled()
          : method === 'passkey'
            ? await unlock(backup)
            : (generated.current ?? recovery.current.value.trim())
      if (signal.aborted) return
      if (!/^\d{13}-[\w-]{86}$/.test(value)) {
        if (method === 'local') {
          setLocal(false)
          throw Error('The temporary unlock ended. Use your saved key or a passkey.')
        }
        recovery.current.focus()
      }
      const mobile = await connectFirefox(
        value,
        (show) => {
          setProfileHelp(show)
          report(show ? 'Check Firefox for a profile confirmation.' : '')
        },
        signal,
      )
      if (signal.aborted) return
      clear()
      setPhase('pending')
      report(
        mobile
          ? 'Your account will open when Firefox starts syncing.'
          : 'Firefox accepted your sign-in. Your account will open when syncing starts.',
      )
      void watchSync(signal, report)
    } catch (error) {
      if (signal.aborted) return
      if (!linked && error instanceof KeyMismatch) {
        clear()
        setPhase('mismatch')
        report(
          'This account already has a different key. Use the one saved when Sync was first connected.',
        )
        return
      }
      submitting.current = false
      setPhase('retry')
      report(error.message)
    }
  }

  const form = (
    <form
      id="key-form"
      method="post"
      hidden={phase === 'loading'}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {!linked && (
        <p>
          This key unlocks your synced data on other devices. Save it as the password for AT Fire
          Sync in your password manager, or download a copy.
        </p>
      )}
      <label for="username">Atmosphere account</label>
      <input id="username" name="username" autocomplete="username" value={username} readOnly />
      <label for="recovery">Sync recovery key</label>
      <input
        ref={recovery}
        id="recovery"
        type={visible ? 'text' : 'password'}
        required
        autocomplete={linked ? 'current-password' : 'new-password'}
        placeholder={linked ? 'Autofill or paste your saved key' : ''}
        readOnly={busy}
        onInput={checkGenerated}
      />
      <div class="af-row">
        <button type="button" class="af-small" onClick={() => setVisible(!visible)}>
          {visible ? 'Hide key' : 'Show key'}
        </button>
        <button type="button" class="af-small" aria-live="polite" onClick={copy}>
          {copyLabel}
        </button>
        {!linked && (
          <button
            type="button"
            class="af-small"
            id="download-backup"
            onClick={() => saveKey(generated.current)}
          >
            Download key
          </button>
        )}
      </div>
      <KeyFile
        fieldRef={recovery}
        disabled={busy}
        getGenerated={linked ? undefined : () => generated.current}
        onInput={() => {
          setVisible(false)
          setSaved(false)
          checkGenerated()
        }}
      />
      {!linked && (
        <div id="af-generated">
          <p class="af-note">
            Keep your key private. The downloaded file isn’t encrypted. We can’t recover a lost key
            for you.
          </p>
          <label>
            <input
              id="key-saved"
              type="checkbox"
              required
              autocomplete="off"
              checked={saved}
              onChange={(event) => {
                if (!checkGenerated()) event.currentTarget.checked = false
                setSaved(event.currentTarget.checked)
              }}
            />
            I’ve saved my recovery key.
          </label>
        </div>
      )}
      <p>
        <button
          type="submit"
          class="af-action"
          id="key-submit"
          disabled={busy || (!linked && !saved)}
        >
          {busy ? 'Waiting for Firefox…' : phase === 'retry' ? 'Try again' : 'Connect this profile'}
        </button>
      </p>
      {linked && (
        <p>
          <a href="/reset">Forgot your recovery key?</a>
        </p>
      )}
    </form>
  )

  return (
    <>
      <h1>
        {linked ? 'Connect Firefox' : pending ? 'Connecting Firefox' : 'Save your recovery key'}
      </h1>
      <div class="af-panel">
        {reset && <p>Sync has been reset. Replace your old key with this one.</p>}
        {!pending &&
          !mismatch &&
          (linked ? (
            <>
              <button
                type="button"
                class="af-action"
                id="use-local-key"
                hidden={!local}
                disabled={busy}
                onClick={() => submit('local')}
              >
                Use the key unlocked in this browser
              </button>
              <button
                type="button"
                class="af-action"
                id="unlock-passkey"
                hidden={!backup}
                disabled={busy}
                onClick={() => submit('passkey')}
              >
                Unlock with passkey
              </button>
              <details id="manual-key" open={backup === false}>
                <summary>
                  {backup === false ? 'Use your recovery key' : 'Use your recovery key instead'}
                </summary>
                {form}
              </details>
            </>
          ) : (
            form
          ))}
        <output aria-live="polite" data-pending={pending ? 'true' : undefined}>
          {status}
        </output>
        {mismatch && (
          <p id="use-existing">
            <a href="/connect">Continue with your existing recovery key</a>
          </p>
        )}
        {profileHelp && (
          <p id="profile-help">
            <a href="/setup#profile-limit" target="_blank" rel="noopener noreferrer">
              Seeing “Account limit reached for this profile”? ↗
            </a>
          </p>
        )}
        {pending && (
          <p id="view-account">
            <a href="/settings">View account &amp; devices →</a>
          </p>
        )}
      </div>
    </>
  )
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('#connect-controls')
  if (root) {
    const { username, linked, reset, draftKey } = root.dataset
    render(
      <Connect
        username={username}
        linked={linked === 'true'}
        reset={reset === 'true'}
        draftKey={draftKey}
      />,
      root,
    )
  } else setupQR()
}
