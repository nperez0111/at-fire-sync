import { select, recovery, status, post, saveKey, lastSync } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { setupQR } from './pair.jsx'
import { register, supported, unlock, wrap, PasskeyEncryptionError } from './passkey.js'
const newKey = () => Date.now() + '-' + encode(crypto.getRandomValues(new Uint8Array(64)))
const form = select('#key-form')
if (form) setupLogin()
else setupQR()

async function watchSync() {
  const deadline = Date.now() + 90000
  let active = true
  addEventListener(
    'pagehide',
    () => {
      active = false
    },
    { once: true },
  )
  while (active && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    if (!active) return
    const latest = await lastSync()
    if (latest) {
      status.dataset.success = 'true'
      status.textContent = `Sync traffic confirmed ✓ ${new Date(latest * 1000).toLocaleString()}. Check a test bookmark on both devices.`
      return
    }
  }
  status.textContent =
    'Sync hasn’t been confirmed. Choose Settings → Sync → Sync Now and check a test bookmark.'
}

function setupLogin() {
  const saved = select('#key-saved')
  const next = select('#key-submit')
  const connect = select('#skip-passkey') || next
  const passkey = select('#unlock-passkey')
  const create = select('#create-passkey')
  let generated
  const clear = () => {
    generated = undefined
    recovery.value = ''
  }
  addEventListener('pagehide', clear)
  addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload()
  })
  if (saved) {
    generated = recovery.value = newKey()
    setupEnrollment(submit, () => generated)
    // Expose an ordinary password field to managers, but never accept a
    // replacement password as encryption material on first setup.
    const check = () => {
      if (recovery.value !== generated) {
        recovery.value = generated
        saved.checked = false
        status.textContent =
          'Save the generated key exactly as shown. A different password won’t work.'
      }
      next.disabled = !saved.checked
    }
    recovery.oninput = check
    saved.onchange = check
    select('#download-backup').onclick = () => saveKey(generated)
    form.onsubmit = (event) => {
      event.preventDefault()
      check()
      if (next.disabled || form.hidden) return
      status.textContent = ''
      form.hidden = true
      // Password managers may inspect the form after our submit listener.
      // Keep the field intact until the connection finishes or the page closes.
      recovery.type = 'password'
      select('.af-setup h1').textContent = 'Add a passkey?'
      select('#enroll').hidden = false
      connect.onclick = () => submit()
    }
    select('#review-key').onclick = () => {
      if (connect.disabled || connect.hidden) return
      recovery.value = generated
      saved.checked = false
      check()
      select('#enroll').hidden = true
      select('.af-setup h1').textContent = 'Save your recovery key'
      select('[data-reveal="recovery"]').textContent = 'Show key'
      form.hidden = false
    }
  } else {
    form.onsubmit = (event) => {
      event.preventDefault()
      submit()
    }
  }
  if (passkey) {
    Promise.all([supported(), post('/passkey/load', {})])
      .then(([available, account]) => {
        if (connect.disabled) return
        if (!account.entries.length || !available) return showManual()
        passkey.hidden = false
        passkey.onclick = () => submit(account)
      })
      .catch(showManual)
  }
  async function submit(accountBackup, backup) {
    if (connect.disabled) return
    status.textContent = ''
    status.removeAttribute('data-success')
    const match = /^(\d{13})-([\w-]{86})$/.exec(generated ?? recovery.value.trim())
    if (!match && !accountBackup) {
      status.textContent = 'Autofill or paste the full recovery key saved on your first device.'
      recovery.focus()
      return
    }
    connect.disabled = true
    if (create) create.disabled = true
    if (passkey) passkey.disabled = true
    recovery.readOnly = true
    connect.textContent = 'Waiting for Firefox…'
    try {
      const key = accountBackup ? /^(\d{13})-([\w-]{86})$/.exec(await unlock(accountBackup)) : match
      const { proof, kid, k } = await derive(key)
      const { transaction, ios, ...account } = await post('/begin', {})
      if (!(await firefox('can_link_account', account, ios?.platform))?.ok)
        throw Error('Firefox cancelled sign-in.')
      const flow = ios || (await firefox('oauth_flow_begin', { scopes: [scope, 'profile'] }))
      const jwe = await encrypt(flow, kid, k)
      const { sessionToken, code } = await post('/finish', {
        transaction,
        proof,
        kid,
        challenge: flow.code_challenge,
        jwe,
        passkey: backup,
      })
      await deliver(account, sessionToken, code, flow.state, ios?.platform)
      if (create) {
        select('.af-setup h1').textContent = 'Connect Firefox'
        if (backup)
          select('#enroll').textContent =
            'Passkey saved. Use it to unlock Sync on your other devices.'
        else select('#enroll').hidden = true
      }
      clear()
      if (passkey) select('#manual-key').hidden = true
      if (passkey) passkey.hidden = true
      connect.textContent = ios ? 'Sent to Firefox' : 'Profile connected ✓'
      status.dataset.pending = 'true'
      status.textContent = ios
        ? 'Check Firefox Settings for your account, then sync a test bookmark.'
        : 'Firefox accepted the login. Waiting for sync… You can choose Settings → Sync → Sync Now.'
      if (!ios) {
        const add = document.createElement('a')
        add.href = '/setup#add'
        add.textContent = 'Add another device →'
        status.after(add)
      }
      void watchSync()
      return true
    } catch (e) {
      recovery.readOnly = false
      if (passkey) passkey.disabled = false
      if (create) create.disabled = false
      connect.disabled = false
      connect.textContent = 'Try again'
      status.textContent = e.message
    }
  }
}

function showManual() {
  select('#manual-key summary').textContent = 'Use a recovery key'
  select('#manual-key').open = true
}

async function setupEnrollment(submit, getKey) {
  const button = select('#create-passkey')
  const info = select('#enroll-info')
  const skip = select('#skip-passkey')
  button.disabled = true
  let account
  try {
    if (!(await supported())) {
      info.textContent =
        'This browser doesn’t support passkey encryption. Your saved recovery key is all you need.'
      button.hidden = true
      return
    }
    account = await post('/passkey/load', {})
    if (account.entries.length) {
      info.textContent = 'A passkey already exists for this account.'
      button.textContent = 'Unlock with passkey'
      button.onclick = () => submit(account)
      button.disabled = recovery.readOnly
      return
    }
  } catch {
    info.textContent =
      'Couldn’t check passkey availability. Connect with your saved key and add a passkey later.'
    button.hidden = true
    return
  }
  let registration, backup
  button.disabled = recovery.readOnly
  button.onclick = async () => {
    if (button.disabled || recovery.readOnly) return
    button.disabled = true
    skip.hidden = true
    status.textContent = ''
    try {
      if (!registration) {
        registration = await register(account.did)
        info.textContent = 'Use your new passkey once more to finish connecting Firefox.'
        button.textContent = 'Confirm passkey and connect'
        return
      }
      backup ??= { did: account.did, envelope: await wrap(account.did, registration, getKey()) }
      button.textContent = 'Connecting…'
      if (!(await submit(undefined, backup))) button.textContent = 'Retry connection'
    } catch (error) {
      if (error instanceof PasskeyEncryptionError) {
        registration = undefined
        info.textContent = error.message
        button.textContent = 'Try another provider'
      } else {
        status.textContent =
          error.name === 'NotAllowedError'
            ? 'Passkey request cancelled or timed out. Try again or skip this step.'
            : 'Couldn’t finish passkey setup. Try again or skip this step.'
      }
    } finally {
      skip.hidden = !!backup
      button.disabled = recovery.readOnly
    }
  }
}
