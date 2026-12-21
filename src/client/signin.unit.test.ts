import { afterEach, expect, test, vi } from 'vitest'
import { setupKey } from './session.js'
import { watchSync } from './signin.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('resuming a draft distinguishes the original key from a new, separate backup', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => storage.get(name),
    setItem: (name: string, value: string) => storage.set(name, value),
  })
  const wrappingKey = btoa('a'.repeat(32))
  const first = await setupKey(wrappingKey, () => 'first')
  expect(first.note).toBe('')
  const resumed = await setupKey(wrappingKey, () => 'second')
  expect(resumed.value).toBe(first.value)
  expect(resumed.note).toContain('resuming an unfinished setup')
  const fresh = await setupKey(btoa('b'.repeat(32)), () => 'third')
  expect(fresh.value).toBe('third')
  expect(fresh.note).toContain('Keep any saved keys')
  expect(fresh.note).toContain('save this new key separately')
})

test('after 90 seconds Sync offers Overview without assuming a desktop settings path', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', async () => Response.json({ lastSuccess: null }))
  const report = vi.fn()
  const done = watchSync(new AbortController().signal, report)
  await vi.advanceTimersByTimeAsync(89999)
  expect(report).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await done
  expect(report).toHaveBeenCalledWith(expect.stringContaining('If available, choose Sync Now'))
  expect(report).toHaveBeenCalledWith(expect.stringContaining('open Overview'))
})
