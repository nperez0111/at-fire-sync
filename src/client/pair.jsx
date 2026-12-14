/** @jsxImportSource hono/jsx/dom */
import { render, useEffect, useRef, useState } from 'hono/jsx/dom'
import { encode } from 'uqr'
import { pairingPolling } from './pair-polling.js'
import { post } from './form.js'
import { text, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { supported, unlock } from './passkey.js'
import { recalled, remember } from './session.js'
import { setupKeyFile } from './key-file.js'

function drawQR(canvas, url) {
  const { data } = encode(url, { ecc: 'M', border: 4 })
  const ctx = canvas.getContext('2d')
  // Keep each module on whole pixels and center the code in the canvas.
  const scale = Math.floor(canvas.width / data.length)
  const offset = Math.floor((canvas.width - scale * data.length) / 2)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'black'
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(offset + x * scale, offset + y * scale, scale, scale)
    })
  })
}

async function comparisonNumber(key, flow) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    text.encode(JSON.stringify([key, flow.keys_jwk, flow.code_challenge, flow.state])),
  )
  return String(new DataView(bytes).getUint32(0) % 1000000).padStart(6, '0')
}

function Pairing({ phone, fragment, username }) {
  const recovery = useRef(null)
  const canvas = useRef(null)
  const pollingRef = useRef()
  const polling = (pollingRef.current ??= pairingPolling(phone))
  const [seconds, setSeconds] = useState(0)
  const [busy, setBusy] = useState(false)
  const [backup, setBackup] = useState(null)
  const [error, setError] = useState('')
  const [screen, setScreen] = useState({
    initial: true,
    message: phone
      ? 'Continue only if you scanned the QR code on your own computer.'
      : 'Unlock Sync on this computer to see your QR code.',
    label: phone ? 'Continue' : 'Show QR code',
  })

  function clear() {
    polling.stop()
    if (canvas.current) canvas.current.width = 0
    if (recovery.current) recovery.current.value = ''
  }

  function finish(message) {
    clear()
    setScreen({ message })
  }

  useEffect(() => {
    if (!phone && screen.initial) return setupKeyFile(recovery.current)
  }, [screen.initial])

  useEffect(() => {
    if (!phone) {
      void start()
    }
    const leave = () => finish('Start over to pair a device.')
    addEventListener('pagehide', leave)
    return () => {
      removeEventListener('pagehide', leave)
      clear()
    }
  }, [])

  async function start() {
    const value = await recalled()
    if (!polling.active) return
    if (value) {
      setBusy(true)
      try {
        await show(false, value)
        return
      } catch (error) {
        if (!polling.active) return
        setError(error.message)
        if (!recovery.current) return finish('Start over to pair a device.')
      } finally {
        setBusy(false)
      }
    }
    try {
      const [available, account] = await Promise.all([supported(), post('/passkey/load', {})])
      if (polling.active) setBackup(available && account.entries.length ? account : false)
    } catch {
      setBackup(false)
    }
  }

  async function scan() {
    const id = fragment.get('channel_id')
    const key = fragment.get('channel_key')
    if (!id || !key) throw Error('In Firefox Settings, tap “Ready to Scan” and scan a new QR code.')
    const { ticket, name, account, mobile } = await post('/pair/join', {
      id,
      key,
      query: location.search,
    })
    const number = await comparisonNumber(key, mobile)
    if (!polling.active) return
    setScreen({
      number,
      message: 'Approve on your computer only if both devices show this number.',
    })
    const result = await polling.poll('/pair/receive', { id, ticket }, 'code')
    if (!polling.active) return
    setScreen({
      number,
      message: `Sync approved for ${name}. Continue only if the numbers matched on your own devices.`,
      label: 'Finish signing in',
      async confirm() {
        if (!(await firefox('can_link_account', account, mobile.platform))?.ok)
          throw Error('Firefox cancelled sign-in.')
        if (!polling.active) return
        await deliver(
          account,
          result.sessionToken,
          result.code,
          mobile.state,
          mobile.platform,
          'pairing',
        )
        await waitForSync(result.receipt)
      },
    })
  }

  async function show(usePasskey, cached) {
    const value = cached ?? (usePasskey ? await unlock(backup) : recovery.current.value.trim())
    if (!polling.active) return
    const match = /^(\d{13})-([\w-]{86})$/.exec(value)
    if (!match) throw Error('Paste your full saved recovery key.')
    const { proof, kid, k } = await derive(match)
    const channel = await post('/pair/start', { proof, kid, cached: !!cached })
    const { id } = channel
    if (!cached) await remember(value, channel.wrappingKey)
    if (!polling.active) return
    recovery.current.value = ''
    let key, previous
    function update(status) {
      polling.resetCountdown(status, setSeconds, () =>
        finish('Pairing expired. Start over for a new code.'),
      )
      const next = status.key
      if (!next || !polling.active) return
      previous = key
      key = next
      drawQR(canvas.current, `${location.origin}/pair#channel_id=${id}&channel_key=${key}`)
      setScreen({
        qr: true,
        message:
          'On your phone or tablet, open Firefox Settings, tap “Ready to Scan” and scan this QR code.',
      })
    }
    update(channel)
    const result = await polling.poll('/pair/status', { id }, 'mobile', update)
    if (!polling.active) return
    const { mobile } = result
    const number = await comparisonNumber(result.usedPrevious ? previous : key, mobile)
    if (!polling.active) return
    setScreen({
      number,
      message: 'Approve only if this number matches the one on your phone or tablet.',
      label: 'Numbers match — approve',
      async confirm() {
        const jwe = await encrypt(mobile, kid, k)
        if (!polling.active) return
        const { receipt } = await post('/pair/approve', {
          id,
          challenge: mobile.code_challenge,
          jwe,
        })
        await waitForSync(receipt)
      },
    })
  }

  async function waitForSync(receipt) {
    if (!polling.active) return
    if (canvas.current) canvas.current.width = 0
    setScreen({
      message: phone
        ? 'Waiting for Firefox to start syncing…'
        : 'Finish signing in on your phone or tablet. This page will update when it syncs.',
    })
    const synced = await polling.waitForSync(receipt)
    if (!polling.active) return
    if (synced) {
      clear()
      setScreen({ synced: true })
    } else {
      finish(
        'We couldn’t confirm the first sync. On your phone or tablet, open Firefox Settings → Sync and tap Sync Now.',
      )
    }
  }

  async function run(usePasskey = false) {
    if (busy || !polling.active) return
    setBusy(true)
    setError('')
    try {
      if (screen.confirm) await screen.confirm()
      else if (phone) await scan()
      else await show(usePasskey)
    } catch (e) {
      if (!polling.active) return
      if (!recovery.current || !screen.initial) finish('Start over to pair a device.')
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  if (screen.synced)
    return (
      <section class="pair-success orbit-arrival" role="status">
        <img src="/flight.svg" alt="" width="1000" height="454" />
        <h2>You’re in orbit!</h2>
        <p>Your first sync is complete. Pick up where you left off on either device.</p>
        {phone ? (
          <p>You can close this tab.</p>
        ) : (
          <a class="af-action" href="/settings/clients">
            View your devices →
          </a>
        )}
      </section>
    )

  return (
    <>
      <p id="qr-step" aria-live="polite">
        {!phone && screen.initial && backup === null ? 'Preparing your QR code…' : screen.message}
      </p>
      {screen.qr && (
        <p>
          Valid for{' '}
          <span role="timer">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>{' '}
          · Refreshes automatically
        </p>
      )}
      {!phone && (
        <>
          {screen.initial && (
            <div hidden={backup === null}>
              {backup && (
                <button type="button" class="af-action" disabled={busy} onClick={() => run(true)}>
                  Unlock with passkey
                </button>
              )}
              <details id="manual-key" open={backup === false}>
                <summary>
                  {backup === false ? 'Use your recovery key' : 'Use your recovery key instead'}
                </summary>
                <form
                  method="post"
                  onSubmit={(event) => {
                    event.preventDefault()
                    run()
                  }}
                >
                  <input type="hidden" name="username" autocomplete="username" value={username} />
                  <label for="recovery">Sync recovery key</label>
                  <input
                    ref={recovery}
                    id="recovery"
                    type="password"
                    autocomplete="current-password"
                    placeholder="Autofill or paste your saved key"
                    readOnly={busy}
                  />
                  <label for="key-file">Or choose your saved .txt file</label>
                  <input
                    type="file"
                    id="key-file"
                    accept=".txt"
                    aria-describedby="key-file-help"
                    disabled={busy}
                  />
                  <small id="key-file-help">The file stays on this device.</small>
                  <p role="status" id="key-file-result"></p>
                  <button type="submit" class="af-action" id="qr-action" disabled={busy}>
                    Show QR code
                  </button>
                </form>
              </details>
            </div>
          )}
          <canvas
            ref={canvas}
            width="320"
            height="320"
            hidden={!screen.qr}
            id="qr-image"
            aria-label="Scan with Firefox on your mobile device"
          />
        </>
      )}
      <strong id="qr-number">{screen.number}</strong>
      {screen.label && (phone || !screen.initial) && (
        <button
          type="button"
          class="af-action"
          id="qr-action"
          disabled={busy}
          onClick={() => run()}
        >
          {screen.label}
        </button>
      )}
      <output aria-live="polite">{error}</output>
    </>
  )
}

export function setupQR() {
  const fragment = new URLSearchParams(location.hash.slice(1))
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  const { mode, username } = document.querySelector('#qr-screen').dataset
  render(
    <Pairing phone={mode === 'phone'} username={username} fragment={fragment} />,
    document.querySelector('#qr-controls'),
  )
}
