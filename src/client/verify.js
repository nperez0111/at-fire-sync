import { derive, encode, text } from './keys.js'
import { post, saveKey, select } from './form.js'
import { register, supported, unlock, wrap } from './passkey.js'
import { recalled } from './session.js'

const field = select('#backup')
const button = select('#verify')
const verdict = select('#verdict')
const digest = async (value) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

async function validate(value) {
  const match = /^(\d{13})-([\w-]{86})$/.exec(value)
  if (!match)
    throw Error('Paste the full recovery key, including the numbers and dash at the start.')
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
    verdict.textContent = 'This recovery key matches your Sync account.'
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
for (const input of [field, select('#passkey-key')]) {
  let timeout
  input.addEventListener('input', () => {
    clearTimeout(timeout)
    timeout = setTimeout(() => {
      input.value = ''
    }, 120000)
  })
}
button.addEventListener('click', verify)
const info = select('#passkey-info')
const result = select('#passkey-result')
const add = select('#add-passkey')
const retry = select('#retry-passkeys')
const list = select('#passkey-list')
const reveal = select('#reveal-key')
const preview = select('#key-preview')
const key = select('#revealed-key')
const editor = select('#passkey-editor')
const form = select('#passkey-form')
const name = select('#passkey-name')
const auth = select('#passkey-key')
const submit = select('#save-passkey')
const feedback = select('#editor-result')
let account
let available
let remembered = false
let change
let expiry
let generation = 0

function message(error) {
  if (error.name === 'NotAllowedError') return 'Passkey unavailable or cancelled. Try again.'
  if (error.name === 'InvalidStateError')
    return 'This passkey is already registered. Choose another.'
  if (error instanceof TypeError)
    return 'Couldn’t complete the request. Check your connection and try again.'
  return error.message
}

function hideKey() {
  clearTimeout(expiry)
  key.textContent = ''
  preview.hidden = true
  reveal.hidden = false
}

function clearChange() {
  clearTimeout(change?.timer)
  if (change) change.value = ''
  change = null
  auth.value = ''
  editor.close()
}

addEventListener('pagehide', () => {
  generation++
  field.value = ''
  hideKey()
  clearChange()
})
addEventListener('visibilitychange', () => {
  if (document.hidden) hideKey()
})
select('#hide-key').onclick = hideKey
select('#download-key').onclick = () => {
  if (key.textContent) saveKey(key.textContent)
}

async function checkPasskey(entry) {
  const current = generation
  const status = entry ? result : select('#key-result')
  hideKey()
  select('#passkey-controls').disabled = reveal.disabled = true
  status.textContent = entry || !remembered ? 'Waiting for your passkey…' : 'Opening your key…'
  try {
    const value =
      !entry && remembered
        ? await sessionValue()
        : await unlock(entry ? { did: account.did, envelope: entry.envelope } : account)
    await validate(value)
    if (generation !== current) return
    status.textContent = entry ? `“${entry.name}” unlocks the correct Sync key.` : ''
    if (!entry && !document.hidden) {
      key.textContent = value
      preview.hidden = false
      reveal.hidden = true
      expiry = setTimeout(hideKey, 60000)
    }
  } catch (error) {
    status.textContent = message(error)
  } finally {
    select('#passkey-controls').disabled = reveal.disabled = false
  }
}

function row(entry, index) {
  const item = document.createElement('li')
  const title = document.createElement('bdi')
  title.textContent = entry.name
  item.append(title)
  for (const action of ['Test', 'Rename', 'Remove']) {
    if (action === 'Test' && !available) continue
    const control = document.createElement('button')
    control.type = 'button'
    control.id = `${action.toLowerCase()}-passkey-${index}`
    control.textContent = action
    control.setAttribute('aria-label', `${action} ${entry.name}`)
    control.onclick = () => (action === 'Test' ? checkPasskey(entry) : edit(action, entry))
    item.append(control)
  }
  return item
}

async function sessionValue() {
  const value = await recalled()
  if (!value) {
    remembered = false
    throw Error('Your recovery key is locked again. Reload the page to see your options.')
  }
  return value
}

async function refresh() {
  retry.hidden = add.hidden = select('#key-access').hidden = true
  list.textContent = ''
  info.textContent = 'Checking your Space…'
  const passkeys = Promise.all([post('/passkey/load', {}), supported()]).catch(() => null)
  remembered = await recalled()
    .then(async (value) => {
      if (!value) return false
      await validate(value)
      return true
    })
    .catch(() => false)
  select('#key-access').hidden = !remembered
  select('#key-help').textContent = remembered
    ? 'Your key stays unlocked for 15 minutes. Keep a separate copy somewhere private.'
    : 'Use a passkey to view or download your recovery key. Keep it private.'
  try {
    const loaded = await passkeys
    if (!loaded) throw Error()
    ;[account, available] = loaded
    const count = account.entries.length
    list.replaceChildren(...account.entries.map(row))
    add.hidden = !available || count >= 10
    select('#key-access').hidden = !remembered && (!available || !count)
    info.textContent = count
      ? `${count} of 10 saved for ${location.host}.`
      : 'No passkeys saved for this site yet.'
    if (count >= 10) info.textContent += ' Remove one to add another.'
    if (!available)
      info.textContent +=
        ' Passkey encryption is unavailable in this browser. Use your saved recovery key.'
  } catch {
    retry.hidden = false
    info.textContent = 'Couldn’t load your passkeys. Try again or sign in again.'
  }
}

function edit(action, entry) {
  hideKey()
  field.value = ''
  result.textContent = feedback.textContent = ''
  const removing = action === 'Remove'
  const last = removing && account.entries.length === 1
  const cached = action === 'Add' && remembered
  const manual = !cached && (last || !available || !account.entries.length)
  change = { action, entry, last, manual, cached }
  select('#editor-title').textContent = entry ? `${action} “${entry.name}”` : 'Add passkey'
  select('#editor-info').textContent = removing
    ? (last
        ? 'This is your last passkey. Re-enter your saved recovery key to keep access to Sync. '
        : '') + 'Removing the encrypted backup won’t delete the passkey from your password manager.'
    : action === 'Add'
      ? 'Choose a unique name. You’ll create a passkey, then use it to encrypt a copy of your recovery key.'
      : 'Only the name shown on this site will change.'
  select('#name-field').hidden = removing
  name.value = entry?.name ?? ''
  name.readOnly = false
  select('#auth-field').hidden = cached
  select('#auth-field').open = manual
  select('#auth-field summary').hidden = manual
  auth.value = ''
  submit.textContent = action === 'Add' ? 'Continue' : removing ? 'Remove backup' : 'Save name'
  submit.classList.toggle('danger', removing)
  editor.showModal()
  if (removing && manual) auth.focus()
  else if (removing) submit.focus()
  else name.select()
}

async function prepare(pending) {
  const { action, entry, last, manual } = pending
  const { did, entries } = account
  const label = name.value.trim()
  if (action !== 'Remove') {
    if (!label || label.length > 48 || /[\p{Cc}\p{Cf}]/u.test(label))
      throw Error('Enter a name with 1 to 48 visible characters.')
    if (
      entries.some((other) => other !== entry && other.name.toLowerCase() === label.toLowerCase())
    )
      throw Error('That name is already in use. Choose another.')
  }

  // Keep each credential prompt on a fresh user gesture.
  if (pending.registration) {
    const envelope = await wrap(did, pending.registration, pending.value)
    return { did, ...pending.binding, name: label, envelope }
  }
  if (pending.binding) {
    pending.registration = await register(did, entries)
    if (pending !== change) return
    submit.textContent = 'Confirm passkey and save'
    feedback.textContent = 'Use the new passkey to finish saving your backup.'
    return
  }

  const input = select('#auth-field').open ? auth.value.trim() : ''
  auth.value = ''
  const value = pending.cached
    ? await sessionValue()
    : input || (manual ? '' : await unlock(account))
  const binding = await validate(value)
  if (pending !== change) return
  if (action === 'Rename') return { did, ...binding, id: entry.envelope.id, name: label }
  if (action === 'Remove') {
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

  pending.binding = binding
  pending.value = value
  pending.timer = setTimeout(() => {
    clearChange()
    result.textContent = 'For your security, the change expired. Please start again.'
  }, 120000)
  name.readOnly = true
  select('#auth-field').hidden = true
  submit.textContent = 'Create passkey'
  feedback.textContent = 'Key verified. Choose where to store your new passkey.'
}

form.onsubmit = async (event) => {
  event.preventDefault()
  const pending = change
  const controls = select('#editor-fields')
  if (!pending || controls.disabled) return
  controls.disabled = true
  feedback.textContent = ''
  let data
  try {
    data = await prepare(pending)
  } catch (error) {
    if (pending === change) feedback.textContent = message(error)
  } finally {
    controls.disabled = false
  }
  if (!data || pending !== change) return
  const { action } = pending
  clearChange()
  select('#passkey-controls').disabled = reveal.disabled = true
  result.textContent = 'Saving changes…'
  try {
    await post(`/passkey/${action === 'Add' ? 'save' : action.toLowerCase()}`, data)
    result.textContent =
      action === 'Add'
        ? 'Passkey saved. Test it before signing out.'
        : action === 'Rename'
          ? 'Passkey renamed.'
          : 'Encrypted backup removed.'
  } catch (error) {
    result.textContent = `Couldn’t confirm the change. ${message(error)}`
  }
  await refresh()
  select('#passkey-controls').disabled = reveal.disabled = false
}
editor.oncancel = clearChange
select('#cancel-passkey').onclick = clearChange
add.onclick = () => edit('Add')
retry.onclick = refresh
reveal.onclick = () => checkPasskey()
void refresh()
