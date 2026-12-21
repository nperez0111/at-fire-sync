async function readKey(file: File) {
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

export function keyReader(report: (message: string) => void) {
  let revision = 0
  function cancel() {
    revision++
  }
  function reset() {
    cancel()
    report('')
  }
  async function choose(
    file: File,
    input: (value: string) => boolean | void,
    getGenerated?: () => string | undefined,
  ) {
    // A failed selection must not leave a previous key ready to submit.
    if (!getGenerated) input('')
    const current = ++revision
    report('Reading file…')
    let value
    try {
      value = await readKey(file)
    } catch (error) {
      if (current === revision)
        report(error instanceof Error ? error.message : 'Couldn’t read this file.')
      return
    }
    if (current !== revision) return
    if (getGenerated) {
      report(
        value === getGenerated()
          ? 'The file matches your new recovery key.'
          : 'This file doesn’t match the key shown here. Keep the file. Check the server address and account before continuing. Save any new key separately.',
      )
      return
    }
    if (input(value) !== false) report('Recovery key loaded from the file.')
  }
  return { choose, reset, cancel }
}
