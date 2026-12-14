import { select, recovery, status, post, connect, generate, saveKey, lastSync } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { setupQR } from './pair.jsx'
import { register, supported, unlock, wrap, PasskeyEncryptionError } from './passkey.js'
const newKey = () => Date.now() + '-' + encode(crypto.getRandomValues(new Uint8Array(64)))
function updateActions() {
  const hasKey = !!recovery.value.trim()
  select('#af-generated').textContent = ''
  connect.disabled = false
  if (generate) generate.disabled = hasKey
  select('[data-copy="recovery"]').disabled = !hasKey
}
if (connect) setupLogin()
else setupQR()

function confirmBackup() {
  const message = select('#af-generated')
  message.textContent = 'Save this key privately. The downloaded text file is not encrypted. '
  const download = document.createElement('button')
  download.type = 'button'
  download.className = 'af-small'
  download.textContent = 'Download key'
  download.onclick = () => saveKey()
  const label = document.createElement('label')
  const saved = document.createElement('input')
  saved.type = 'checkbox'
  saved.id = 'key-saved'
  saved.autocomplete = 'off'
  connect.disabled = true
  saved.onchange = () => {
    connect.disabled = !saved.checked
  }
  label.append(saved, 'I’ve saved my recovery key in a safe place.')
  message.append(download, label)
}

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
  recovery.addEventListener('input', updateActions)
  function clearSecrets() {
    recovery.value = ''
  }
  addEventListener('pagehide', () => {
    clearSecrets()
    if (!recovery.readOnly) updateActions()
  })
  updateActions()
  generate?.addEventListener('click', () => {
    recovery.value = newKey()
    updateActions()
    confirmBackup()
    status.textContent = ''
    select('[data-copy="recovery"]').focus()
  })
  const passkey = select('#unlock-passkey')
  const create = select('#create-passkey')
  if (create) setupEnrollment(submit)
  if (passkey) {
    Promise.all([supported(), post('/passkey/load', {})])
      .then(([available, account]) => {
        if (recovery.readOnly) return
        if (!account.entries.length || !available) return showManual()
        passkey.hidden = false
        passkey.onclick = () => submit(account)
      })
      .catch(showManual)
  }
  connect.onclick = () => submit()
  async function submit(accountBackup, enrollment) {
    if (recovery.readOnly || (connect.disabled && !enrollment && !accountBackup)) return
    status.textContent = ''
    status.removeAttribute('data-success')
    const match = /^(\d{13})-([\w-]{86})$/.exec(enrollment?.value ?? recovery.value.trim())
    if (!match && !accountBackup) {
      status.textContent = generate
        ? 'Enter a saved recovery key or generate one on the first device.'
        : 'Paste the full recovery key saved on your first device.'
      recovery.focus()
      return
    }
    connect.disabled = true
    if (create) create.disabled = true
    if (passkey) passkey.disabled = true
    const saved = select('#key-saved')
    if (saved) saved.disabled = true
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
        passkey: enrollment?.backup,
      })
      await deliver(account, sessionToken, code, flow.state, ios?.platform)
      if (create) {
        if (enrollment)
          select('#enroll').textContent =
            'Passkey saved. Use it to unlock Sync on your other devices.'
        else select('#enroll').hidden = true
      }
      clearSecrets()
      select('#manual-key').hidden = true
      if (passkey) passkey.hidden = true
      updateActions()
      connect.disabled = true
      if (generate) generate.disabled = true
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
      if (saved) saved.disabled = false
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

async function setupEnrollment(submit) {
  const button = select('#create-passkey')
  const info = select('#enroll-info')
  const manual = select('#manual-key')
  const fallback = select('#fallback-copy')
  let account
  try {
    if (!(await supported())) {
      info.textContent =
        'This browser doesn’t support passkey encryption. Use a recovery key below.'
      button.hidden = true
      showManual()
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
    info.textContent = 'Couldn’t check passkey availability. Reload to retry or use a recovery key.'
    button.hidden = true
    showManual()
    return
  }
  let registration, value, backup
  const download = select('#download-backup')
  const clear = () => {
    registration = value = backup = undefined
    download.onclick = null
    fallback.hidden = true
  }
  addEventListener('pagehide', clear)
  button.disabled = recovery.readOnly
  button.onclick = async () => {
    if (button.disabled || recovery.readOnly) return
    button.disabled = true
    manual.hidden = true
    status.textContent = ''
    try {
      if (!registration) {
        registration = await register(account.did)
        value = newKey()
        download.onclick = () => saveKey(value)
        fallback.hidden = false
        info.textContent = 'Use your new passkey once more to finish connecting Firefox.'
        button.textContent = 'Confirm passkey and connect'
        return
      }
      backup ??= { did: account.did, envelope: await wrap(account.did, registration, value) }
      button.textContent = 'Connecting…'
      if (await submit(undefined, { value, backup })) clear()
      else button.textContent = 'Retry connection'
    } catch (error) {
      manual.hidden = false
      if (error instanceof PasskeyEncryptionError) {
        clear()
        info.textContent = error.message
        button.textContent = 'Try another provider'
        showManual()
      } else {
        status.textContent =
          error.name === 'NotAllowedError'
            ? 'Passkey request cancelled or timed out. Try again or use a recovery key.'
            : 'Couldn’t finish passkey setup. Try again or use a recovery key.'
      }
    } finally {
      button.disabled = recovery.readOnly
    }
  }
}
