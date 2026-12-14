import { derive, encode, text } from './keys.js'
import { select } from './form.js'
import { setupPasskeys } from './passkey-panel.js'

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
addEventListener('pagehide', () => {
  field.value = ''
})

setupPasskeys(validate, field)
