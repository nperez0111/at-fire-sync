import { derive, encode, text } from './keys.js'
import { post } from './form.js'
import { register, supported, unlock, wrap } from './passkey.js'

const field = document.querySelector('#backup')
const button = document.querySelector('#verify')
const verdict = document.querySelector('#verdict')
const digest = async (value) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

async function validate(value) {
  const match = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!match) throw Error('Paste the complete recovery key including its timestamp.')
  const { kid, proof } = await derive(match)
  if ((await digest(`${kid}:${await digest(proof)}`)) !== button.dataset.checksum)
    throw Error(
      'This key doesn’t match. Keep your connected devices signed in while you look for the original key.',
    )
  return { kid, proof }
}

async function verify() {
  if (button.disabled) return
  const value = field.value.trim()
  field.value = ''
  button.disabled = true
  field.readOnly = true
  try {
    await validate(value)
    verdict.textContent = 'This key matches your Firefox account.'
  } catch (error) {
    verdict.textContent = error.message
  } finally {
    button.disabled = false
    field.readOnly = false
  }
}
field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') verify()
})
field.addEventListener('input', () => {
  verdict.textContent = ''
})
button.addEventListener('click', verify)
addEventListener('pagehide', () => {
  field.value = ''
})

const info = document.querySelector('#passkey-info')
const result = document.querySelector('#passkey-result')
const add = document.querySelector('#add-passkey')
const test = document.querySelector('#test-passkey')
const remove = document.querySelector('#remove-passkey')
let registration
let account
function busy(value) {
  for (const control of [button, add, test, remove]) control.disabled = value
  field.readOnly = value
}

async function refresh() {
  add.hidden = test.hidden = remove.hidden = true
  registration = null
  add.textContent = 'Create passkey'
  try {
    const [data, available] = await Promise.all([post('/passkey/load', {}), supported()])
    account = data
    test.hidden = !available || !data.envelope
    remove.hidden = !data.envelope
    add.hidden = !available || !!data.envelope
    info.textContent = data.envelope
      ? 'Encrypted backup saved. To remove it, enter your recovery key above. This won’t delete the passkey from your password manager.'
      : 'Enter your recovery key above, then create a passkey. You’ll be asked to use it once before saving.'
    if (!available)
      info.textContent +=
        ' Passkey encryption is unavailable in this browser. Use your saved key instead.'
  } catch {
    info.textContent = 'Couldn’t load your passkey backup. Sign in again or use your recovery key.'
  }
}
async function action(control) {
  if (control.disabled) return
  busy(true)
  verdict.textContent = result.textContent = ''
  const { did, envelope } = account
  try {
    if (control === test) {
      await validate(await unlock(account))
      result.textContent = 'Passkey verified. It unlocks the correct Sync key.'
      return
    }
    const value = field.value.trim()
    const binding = await validate(value)
    if (control === remove) {
      if (
        !confirm(
          'Remove this encrypted backup? You’ll need your saved recovery key to connect another device.',
        )
      )
        return
      await post('/passkey/remove', { did, ...binding, id: envelope.id })
      result.textContent = 'Encrypted backup removed.'
    } else if (!registration) {
      registration = await register(did)
      add.textContent = 'Confirm passkey and save'
      result.textContent = 'Use the new passkey to encrypt your backup.'
      return
    } else {
      const wrapped = await wrap(did, registration, value)
      await post('/passkey/save', { did, ...binding, envelope: wrapped })
      result.textContent = 'Backup saved. Try Test passkey before signing out.'
    }
    field.value = ''
    await refresh()
  } catch (error) {
    result.textContent =
      error.name === 'NotAllowedError'
        ? 'Passkey unavailable or cancelled. Your saved recovery key still works.'
        : error.message
  } finally {
    busy(false)
  }
}
for (const control of [add, test, remove]) control.onclick = () => action(control)
void refresh()
