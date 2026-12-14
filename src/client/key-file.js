async function readKey(file) {
  if (!/\.txt$/i.test(file.name)) throw Error('Choose a .txt file saved from AT Fire Sync.')
  if (file.size > 1024)
    throw Error('This file is too large. Choose a file with just one recovery key.')
  let value
  try {
    value = (await file.text()).trim()
  } catch {
    throw Error('Couldn’t read this file. Try choosing it again.')
  }
  if (!/^\d{13}-[\w-]{86}$/.test(value))
    throw Error('Choose a .txt file containing just one complete AT Fire Sync recovery key.')
  return value
}

export function setupKeyFile(field, getGenerated) {
  const picker = document.querySelector('#key-file')
  const result = document.querySelector('#key-file-result')
  let revision = 0
  function reset() {
    revision++
    result.textContent = ''
  }
  async function choose() {
    const file = picker.files[0]
    picker.value = ''
    if (!file || field.readOnly) return
    // A failed selection must not leave a previous key ready to submit.
    if (!getGenerated) {
      field.value = ''
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const current = ++revision
    result.textContent = 'Reading file…'
    let value
    try {
      value = await readKey(file)
    } catch (error) {
      if (current === revision) result.textContent = error.message
      return
    }
    if (current !== revision) return
    if (field.readOnly) return reset()
    if (getGenerated) {
      result.textContent =
        value === getGenerated()
          ? 'The file matches your new recovery key.'
          : 'This file doesn’t match your new key. Download the key above and check the new file.'
      return
    }
    if (field.type === 'text') document.querySelector('[data-reveal="recovery"]').click()
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    result.textContent = 'Recovery key loaded from the file.'
  }
  picker.addEventListener('change', choose)
  field.addEventListener('input', reset)
  addEventListener('pagehide', reset)
  return () => {
    reset()
    picker.removeEventListener('change', choose)
    field.removeEventListener('input', reset)
    removeEventListener('pagehide', reset)
  }
}
