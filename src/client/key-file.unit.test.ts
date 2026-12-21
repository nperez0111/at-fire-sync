import { expect, test, vi } from 'vitest'
import { keyReader } from './key-file.ts'

const key = '1711000000000-' + 'A'.repeat(86)
const other = '1711000000001-' + 'B'.repeat(86)

test('setup compares against the current key without changing the field or firing input', async () => {
  let generated = key
  const report = vi.fn()
  const reader = keyReader(report)
  const input = vi.fn()
  const file = new File([other + '\n'], 'key.txt')
  await reader.choose(file, input, () => generated)
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('doesn’t match'))
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('Keep the file'))
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('Save any new key separately'))
  const pending = reader.choose(file, input, () => generated)
  generated = other
  await pending
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('matches'))
  expect(input).not.toHaveBeenCalled()
})

test('loads one key, respects newer edits and never echoes file data or read errors', async () => {
  let message = ''
  let value = key
  const reader = keyReader((text: string) => {
    message = text
  })
  const select = (file: File) =>
    reader.choose(file, (text: string) => {
      value = text
    })
  const file = new File(['\uFEFF' + other + '\r\n'], 'key.TXT')
  await select(file)
  expect(value).toBe(other)
  const pending = select(file)
  value = key
  reader.reset()
  await pending
  expect(value).toBe(key)
  expect(message).toBe('')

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
    value = key
    const done = select(invalid)
    expect(value).toBe('')
    await done
    expect(message).toBeTruthy()
    expect(message).not.toContain(other)
    expect(message).not.toContain('private')
  }
})

test('leaving during a file read never restores the old key or the pending selection', async () => {
  let value = key
  const reader = keyReader(() => {})
  const pending = reader.choose(new File([other], 'backup.txt'), (text) => {
    value = text
  })
  reader.cancel()
  await pending
  expect(value).toBe('')
})

test('a later selection wins and the size limit is inclusive', async () => {
  const report = vi.fn()
  const input = vi.fn()
  const reader = keyReader(report)
  const first = new File([key], 'key.txt')
  let resolve!: (value: string) => void
  first.text = () =>
    new Promise((done) => {
      resolve = done
    })
  const pending = reader.choose(first, input)
  await reader.choose(new File([other.padEnd(1024)], 'other.txt'), input)
  resolve(key)
  await pending
  expect(input.mock.calls).toEqual([[''], [''], [other]])
  expect(report).toHaveBeenLastCalledWith(expect.stringContaining('loaded'))
})
