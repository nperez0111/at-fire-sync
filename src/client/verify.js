import { derive, encode, text } from './keys.js'

const field = document.querySelector('#backup')
const button = document.querySelector('#verify')
const verdict = document.querySelector('#verdict')
const digest = async (value) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(value))))

async function verify() {
  if (button.disabled) return
  const match = /^(\d{13})-([\w-]{86})$/.exec(field.value.trim())
  field.value = ''
  if (!match) {
    verdict.textContent = 'Paste the complete recovery key including its timestamp.'
    return
  }
  button.disabled = true
  field.readOnly = true
  try {
    const { kid, proof } = await derive(match)
    const checksum = await digest(`${kid}:${await digest(proof)}`)
    verdict.textContent =
      checksum === button.dataset.checksum
        ? 'This key matches your Firefox account.'
        : 'This key doesn’t match. Keep your connected devices signed in while you look for the original key.'
  } catch {
    verdict.textContent = 'Could not verify this key. Try again in Firefox.'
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
