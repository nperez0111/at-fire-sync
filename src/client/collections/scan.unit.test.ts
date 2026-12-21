import { expect, test } from 'vitest'
import { readBatch, scanPages } from './scan.ts'

const items = ['first', 'broken', 'last'].map((id) => ({ id, modified: 3, payload: '' }))

test('a delta follows empty pages and propagates transport failures', async () => {
  const { signal } = new AbortController()
  const pages = scanPages(
    {
      async page(name, options) {
        expect(name).toBe('spaces')
        expect(options?.after).toBe(2)
        expect(options?.limit).toBe(100)
        expect(options?.signal).toBe(signal)
        if (!options?.cursor) return { items: [], next: 'more' }
        expect(options.cursor).toBe('more')
        throw new Error('stale revision')
      },
    },
    'spaces',
    signal,
    100,
    2,
  )
  expect((await pages.next()).value).toEqual([])
  await expect(pages.next()).rejects.toThrow(/stale revision/)
})

test('a failed decryption retains its position and only returns the supplied fallback', async () => {
  const rows = await readBatch(
    items,
    new AbortController().signal,
    async ({ id }) => {
      if (id === 'broken') throw new Error('private data')
      return id
    },
    () => null,
  )
  expect(rows).toEqual(['first', null, 'last'])
})

test('abort during decryption stops subsequent batches without reporting a bad record', async () => {
  const owner = new AbortController()
  const attempts: string[] = []
  const pending = readBatch(
    items,
    owner.signal,
    async ({ id }) => {
      attempts.push(id)
      owner.abort()
      throw new Error()
    },
    () => attempts.push('unreadable'),
    1,
  )
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(attempts).toEqual(['first'])
})
