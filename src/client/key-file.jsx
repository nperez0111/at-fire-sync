/** @jsxImportSource hono/jsx/dom */
import { useLayoutEffect, useRef, useState } from 'hono/jsx/dom'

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

export function keyReader(report) {
  let revision = 0
  function cancel() {
    revision++
  }
  function reset() {
    cancel()
    report('')
  }
  async function choose(file, input, getGenerated) {
    // A failed selection must not leave a previous key ready to submit.
    if (!getGenerated) input('')
    const current = ++revision
    report('Reading file…')
    let value
    try {
      value = await readKey(file)
    } catch (error) {
      if (current === revision) report(error.message)
      return
    }
    if (current !== revision) return
    if (getGenerated) {
      report(
        value === getGenerated()
          ? 'The file matches your new recovery key.'
          : 'This file doesn’t match your new key. Download the key above and check the new file.',
      )
      return
    }
    if (input(value) !== false) report('Recovery key loaded from the file.')
  }
  return { choose, reset, cancel }
}

// Read the secret only at submit time. Keep it out of component state.
export function useBackup() {
  const field = useRef(null)
  const reset = useRef(null)
  const expiry = useRef()
  function clear() {
    clearTimeout(expiry.current)
    if (field.current) field.current.value = ''
    reset.current?.()
  }
  function edited() {
    clearTimeout(expiry.current)
    if (field.current.value) expiry.current = setTimeout(clear, 120000)
  }
  useLayoutEffect(() => () => clearTimeout(expiry.current), [])
  function take() {
    const value = field.current.value.trim()
    clear()
    return value
  }
  return { field, reset, clear, take, edited }
}

export function BackupInput({ backup, label, disabled, onSubmit, onInput, placeholder }) {
  function input() {
    backup.edited()
    onInput?.()
  }
  return (
    <>
      <label for="backup">{label}</label>
      <input
        ref={backup.field}
        id="backup"
        type="password"
        placeholder={placeholder}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        readOnly={disabled}
        onInput={input}
        onKeyDown={(event) => {
          if (disabled || event.key !== 'Enter' || event.isComposing || event.repeat) return
          event.preventDefault()
          onSubmit()
        }}
      />
      <KeyFile
        fieldRef={backup.field}
        resetRef={backup.reset}
        disabled={disabled}
        onInput={input}
      />
    </>
  )
}

export function KeyFile({ fieldRef, resetRef, getGenerated, disabled, onInput }) {
  const [message, report] = useState('')
  const readerRef = useRef()
  const reader = (readerRef.current ??= keyReader(report))
  useLayoutEffect(() => {
    const field = fieldRef.current
    if (resetRef) resetRef.current = reader.reset
    field.addEventListener('input', reader.reset)
    addEventListener('pagehide', reader.reset)
    return () => {
      reader.cancel()
      if (resetRef) resetRef.current = null
      field.removeEventListener('input', reader.reset)
      removeEventListener('pagehide', reader.reset)
    }
  }, [])
  useLayoutEffect(() => {
    if (disabled) reader.reset()
  }, [disabled])

  function choose(event) {
    const picker = event.currentTarget
    const file = picker.files[0]
    picker.value = ''
    const field = fieldRef.current
    if (!file || disabled || field.readOnly) return
    if (getGenerated) onInput?.()
    void reader.choose(
      file,
      (value) => {
        if (field !== fieldRef.current || field.readOnly || picker.disabled) return false
        field.value = value
        onInput?.(value)
      },
      getGenerated,
    )
  }

  return (
    <div>
      <label for="key-file">
        {getGenerated
          ? 'Check your downloaded .txt file (optional)'
          : 'Or choose your saved .txt file'}
      </label>
      <input
        type="file"
        id="key-file"
        accept=".txt"
        aria-describedby="key-file-help"
        disabled={disabled}
        onChange={choose}
      />
      <small id="key-file-help">
        {getGenerated && 'This only compares the file with your new key. '}
        The file stays on this device.
      </small>
      <p role="status" id="key-file-result">
        {message}
      </p>
    </div>
  )
}
