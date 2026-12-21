import { expect, test } from 'vitest'
import { maxPayloadBytes } from '../../../src/space/snapshot.ts'
import { libraryWriter } from './fixtures.ts'

test('only a bound bookmark POST accepts a large three-record move', async () => {
  const { pds, revision, post: send } = await libraryWriter('1')
  const query = await revision()
  const bookmarks = 'storage/bookmarks'
  const records = ['moved_folder', 'toolbar', 'menu'].map((id, i) => ({
    id,
    payload: String(i).repeat(maxPayloadBytes),
  }))
  const body = JSON.stringify(records)
  const post = (path: string, data: string, extra = {}) => send(path + query, data, extra)
  const oversized = ' '.repeat(1024 * 1024 + 1)
  for (const bad of [
    { cookie: '' },
    { origin: 'https://other.example' },
    { 'x-account-binding': '' },
  ])
    expect((await post(bookmarks, oversized, bad)).status).toBe(403)
  expect((await post(bookmarks, oversized)).status).toBe(413)
  expect((await post('storage/spaces', body)).status).toBe(403)
  expect((await post(bookmarks, body, { 'x-sync-proof': '' })).status).toBe(403)
  expect(pds.stats.writes).toBe(0)
  expect((await post(bookmarks, body)).status).toBe(200)
  const items = (await pds.verify()).state.collections[':bookmarks'].items
  for (const { id, payload } of records) expect(items[':' + id].payload).toBe(payload)
})
