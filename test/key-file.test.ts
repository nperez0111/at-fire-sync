import { afterEach, expect, test, vi } from 'vitest'
// @ts-expect-error Browser module is plain JS.
import { setupKeyFile } from '../src/client/key-file.js'

const key = '1711000000000-' + 'A'.repeat(86)
const other = '1711000000001-' + 'B'.repeat(86)

afterEach(() => vi.unstubAllGlobals())

function setup(compare?: () => string) {
  let choose: () => Promise<void>
  const picker = {
    files: [] as File[],
    value: '',
    addEventListener: (_: string, handler: typeof choose) => (choose = handler),
  }
  const field = Object.assign(new EventTarget(), { value: key })
  const result = { textContent: '' }
  vi.stubGlobal('document', {
    querySelector: (id: string) => (id === '#key-file' ? picker : result),
  })
  vi.stubGlobal('addEventListener', vi.fn())
  setupKeyFile(field, compare)
  return {
    field,
    result,
    select(file: File) {
      picker.files = [file]
      picker.value = file.name
      const done = choose()
      expect(picker.value).toBe('')
      return done
    },
  }
}

test('setup compares against the current key without changing the field or firing input', async () => {
  let generated = key
  const { field, result, select } = setup(() => generated)
  const input = vi.fn()
  field.addEventListener('input', input)
  const file = new File([other + '\n'], 'key.txt')
  await select(file)
  expect(result.textContent).toContain('doesn’t match')
  const pending = select(file)
  generated = other
  await pending
  expect(result.textContent).toContain('matches')
  expect(field.value).toBe(key)
  expect(input).not.toHaveBeenCalled()
})

test('loads one key, respects newer edits and never echoes file data or read errors', async () => {
  const { field, result, select } = setup()
  const file = new File(['\uFEFF' + other + '\r\n'], 'key.TXT')
  await select(file)
  expect(field.value).toBe(other)
  const pending = select(file)
  field.value = key
  field.dispatchEvent(new Event('input'))
  await pending
  expect(field.value).toBe(key)
  expect(result.textContent).toBe('')

  const unreadable = new File([], 'private.txt')
  unreadable.text = async () => {
    throw Error(other)
  }
  for (const invalid of [
    new File([other], 'private.pdf'),
    new File([other + '\n' + key], 'private.txt'),
    new File([other + ' '.repeat(1024)], 'private.txt'),
    unreadable,
  ]) {
    await select(invalid)
    expect(field.value).toBe('')
    expect(result.textContent).toBeTruthy()
    expect(result.textContent).not.toContain(other)
    expect(result.textContent).not.toContain('private')
  }
})
