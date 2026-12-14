import { select, recovery, status, post, connect, generate } from './form.js'
import { encode, scope, derive, encrypt } from './keys.js'
import { firefox, deliver } from './webchannel.js'
import { setupQR } from './pair.jsx'
function updateActions() {
  const hasKey = !!recovery.value.trim()
  select('#af-generated').textContent = ''
  if (generate) generate.disabled = hasKey
  select('[data-copy="recovery"]').disabled = !hasKey
}
if (connect) setupLogin()
else setupQR()

function setupLogin() {
  recovery.addEventListener('input', updateActions)
  function clearSecrets() {
    recovery.value = ''
  }
  addEventListener('pagehide', clearSecrets)
  updateActions()
  generate?.addEventListener('click', () => {
    recovery.value = Date.now() + '-' + encode(crypto.getRandomValues(new Uint8Array(64)))
    updateActions()
    select('#af-generated').textContent =
      'Key generated. Copy it now and save it in a password manager.'
    status.textContent = ''
    select('[data-copy="recovery"]').focus()
  })
  connect.onclick = async () => {
    status.textContent = ''
    status.removeAttribute('data-success')
    const match = /^(\d{13})-([\w-]{86})$/.exec(recovery.value.trim())
    if (!match) {
      status.textContent = generate
        ? 'Enter a saved recovery key or generate one on the first device.'
        : 'Paste the full recovery key saved on your first device.'
      recovery.focus()
      return
    }
    connect.disabled = true
    recovery.readOnly = true
    connect.textContent = 'Waiting for Firefox…'
    try {
      const { proof, kid, k } = await derive(match)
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
      })
      await deliver(account, sessionToken, code, flow.state, ios?.platform)
      clearSecrets()
      updateActions()
      if (generate) generate.disabled = true
      connect.textContent = ios ? 'Sent to Firefox' : 'Profile connected ✓'
      if (!ios) status.dataset.success = 'true'
      status.textContent = ios
        ? 'Check Firefox Settings for your account, then sync a test bookmark.'
        : 'Firefox accepted the login. Check Settings → Sync and choose Sync Now. Use your saved recovery key for the next device.'
    } catch (e) {
      recovery.readOnly = false
      connect.disabled = false
      connect.textContent = 'Try again'
      status.textContent = e.message
    }
  }
}
