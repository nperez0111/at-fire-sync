import { select, recovery, status, post, saveKey, lastSync, KeyMismatch } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { setupQR } from './pair.jsx'
import { remember, setupKey, recalled } from './session.js'
import { setupKeyFile } from './key-file.js'
import { supported, unlock } from './passkey.js'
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
    if (!active) return
    if (latest) {
      location.replace('/settings')
      return
    }
  }
  status.textContent =
    'Still waiting for your first sync. Choose Settings → Sync → Sync Now in Firefox, then check your account.'
}

async function setupLogin() {
  const saved = select('#key-saved')
  const next = select('#key-submit')
  const connect = next
  const passkey = select('#unlock-passkey')
  const local = select('#use-local-key')
  const profileHelp = select('#profile-help')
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
    form.hidden = true
    const { value, note } = await setupKey(form.dataset.draftKey, newKey)
    generated = recovery.value = value
    saved.checked = false
    next.disabled = true
    status.textContent = note
    form.hidden = false
    // Expose an ordinary password field to managers, but never accept a
    // replacement password as encryption material on first setup.
    const check = () => {
      if (recovery.readOnly) return
      if (recovery.value !== generated) {
        recovery.value = generated
        saved.checked = false
        status.textContent = 'Save this key exactly as shown. A different password won’t work.'
      }
      next.disabled = !saved.checked
    }
    recovery.oninput = check
    saved.onchange = check
    select('#key-file').addEventListener('change', () => {
      if (recovery.readOnly) return
      saved.checked = false
      check()
    })
    select('#download-backup').onclick = () => saveKey(generated)
    form.onsubmit = (event) => {
      event.preventDefault()
      check()
      if (!next.disabled) return submit()
    }
  } else {
    form.onsubmit = (event) => {
      event.preventDefault()
      submit()
    }
  }
  setupKeyFile(recovery, saved ? () => generated : undefined)
  if (passkey) {
    void recalled().then((value) => {
      if (value && local && !connect.disabled) local.hidden = false
    })
    if (local) local.onclick = () => submit(undefined, true)
    Promise.all([supported(), post('/passkey/load', {})])
      .then(([available, account]) => {
        if (connect.disabled) return
        if (!account.entries.length || !available) return showManual()
        passkey.hidden = false
        passkey.onclick = () => submit(account)
      })
      .catch(showManual)
  }
  async function submit(accountBackup, useLocal = false) {
    if (connect.disabled) return
    profileHelp.hidden = true
    status.textContent = ''
    status.removeAttribute('data-success')
    const match = /^(\d{13})-([\w-]{86})$/.exec(
      useLocal ? await recalled() : (generated ?? recovery.value.trim()),
    )
    if (connect.disabled) return
    if (useLocal && !match) {
      local.hidden = true
      status.textContent = 'The temporary unlock ended. Use your saved key or a passkey.'
      return
    }
    if (!match && !accountBackup) {
      status.textContent = 'Autofill or paste the full recovery key you saved for this account.'
      recovery.focus()
      return
    }
    connect.disabled = true
    if (local) local.disabled = true
    if (passkey) passkey.disabled = true
    recovery.readOnly = true
    connect.textContent = 'Waiting for Firefox…'
    try {
      const key = accountBackup ? /^(\d{13})-([\w-]{86})$/.exec(await unlock(accountBackup)) : match
      const { proof, kid, k } = await derive(key)
      const { transaction, mobile, promptHandle, ...account } = await post('/begin', {})
      // Only the desktop warning uses the handle. Login and Sync keep the stable DID-based identity.
      const prompt = promptHandle ? { ...account, email: promptHandle } : account
      if (!mobile) {
        profileHelp.hidden = false
        status.textContent = 'Check Firefox for a profile confirmation.'
      }
      if (!(await firefox('can_link_account', prompt, mobile?.platform))?.ok)
        throw Error(
          mobile
            ? 'Firefox cancelled sign-in.'
            : 'Firefox didn’t link this profile. If you created a new profile, continue setup there.',
        )
      profileHelp.hidden = true
      status.textContent = ''
      const flow = mobile || (await firefox('oauth_flow_begin', { scopes: [scope, 'profile'] }))
      const jwe = await encrypt(flow, kid, k)
      const { sessionToken, code, wrappingKey } = await post('/finish', {
        transaction,
        proof,
        kid,
        challenge: flow.code_challenge,
        jwe,
      })
      await remember(key[0], wrappingKey)
      await deliver(account, sessionToken, code, flow.state, mobile?.platform)
      if (saved) {
        form.hidden = true
        select('.af-setup h1').textContent = 'Connecting Firefox'
      }
      clear()
      if (passkey) select('#manual-key').hidden = true
      if (passkey) passkey.hidden = true
      if (local) local.hidden = true
      connect.textContent = 'Connecting to your Space…'
      status.dataset.pending = 'true'
      status.textContent = mobile
        ? 'Your account will open when Firefox starts syncing.'
        : 'Firefox accepted your sign-in. Your account will open when syncing starts.'
      select('#view-account').hidden = false
      void watchSync()
      return true
    } catch (e) {
      if (saved && e instanceof KeyMismatch) {
        form.hidden = true
        clear()
        status.textContent =
          'This account already has a different key. Use the one saved when Sync was first connected.'
        select('#use-existing').hidden = false
        return
      }
      if (local) local.disabled = false
      recovery.readOnly = false
      if (passkey) passkey.disabled = false
      connect.disabled = false
      connect.textContent = 'Try again'
      status.textContent = e.message
    }
  }
}

function showManual() {
  select('#manual-key summary').textContent = 'Use your recovery key'
  select('#manual-key').open = true
}
