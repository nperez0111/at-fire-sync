import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'vitest'
import { importRecoveryKey, type SyncStorageOptions } from '../../../packages/client/index.ts'
import { bookmarkSource, openBookmarkSnapshot } from '../../../src/client/bookmark-source.ts'
import { pair, record, snapshot } from '../client/firefox.ts'
import { bookmarkApp, did, path as base } from './fixtures.ts'

test('bookmark saves reuse only pinned ciphertext and refresh skips empty deltas', async () => {
  const root = randomBytes(64)
  const recovery = await importRecoveryKey('1700000000000-' + root.toString('base64url'))
  const { keyId } = recovery
  const keys = record(root, { id: 'keys', default: pair(randomBytes(64)) })
  const crypto = await recovery.openKeys(keys)
  const id = 'example_link'
  const folder = { id: 'toolbar', type: 'folder', children: [id], extra: 42 }
  const link = {
    id,
    type: 'bookmark',
    parentid: 'toolbar',
    title: 'Link',
    bmkUri: 'https://example.org/',
  }
  const { pds, app, page, sync } = await bookmarkApp(keyId, 'https://storage.example.org')
  await pds.seed(
    snapshot({
      crypto: [keys],
      bookmarks: [
        { modified: 1, ...(await crypto.encrypt('bookmarks', folder)) },
        { modified: 1, ...(await crypto.encrypt('bookmarks', link)) },
      ],
    }),
  )
  const headers = { ...page, ...sync, 'x-bookmark-library': '1' }
  const requests: string[] = []
  const options: SyncStorageOptions = {
    did,
    keyId,
    async request(path, init) {
      requests.push(`${init.method} ${path.split('?')[0]}`)
      return app.request(base + path, {
        ...init,
        headers: { ...init.headers, ...headers },
      })
    },
  }
  const controller = new AbortController()
  const { signal } = controller
  const load = bookmarkSource(
    () => openBookmarkSnapshot(options, recovery, signal),
    signal,
    () => {},
  )
  const info = 'GET /info/collections'
  const keyRead = 'GET /storage/crypto'
  const read = 'GET /storage/bookmarks'
  const write = 'POST /storage/bookmarks'
  const initial = await load()
  assert.equal(initial.hasZen, false)
  assert.deepEqual(requests.splice(0), [info, keyRead, read])
  assert.equal(
    (await initial.api.createFolder({ parentId: 'toolbar', title: 'New' })).status,
    'committed',
  )
  assert.deepEqual(requests.splice(0), [write])
  const saved = (await pds.verify()).state.collections[':bookmarks'].items[':toolbar']
  assert.equal(((await crypto.decrypt('bookmarks', saved)) as typeof folder).extra, 42)
  assert.equal((await initial.api.delete(id)).status, 'conflict')
  assert.deepEqual(requests.splice(0), [write])
  const delta = await load()
  assert.deepEqual(requests.splice(0), [info, keyRead, read, read])
  // The folder was in this delta, but the child was only in the old scan.
  assert.equal((await delta.api.delete(id)).status, 'committed')
  assert.deepEqual(requests.splice(0), [read, write])
  const current = await load()
  assert.deepEqual(requests.splice(0), [info, keyRead, read, read])
  const before = pds.stats.calls
  assert.deepEqual([...(await load()).rows], [...current.rows])
  assert.deepEqual(requests.splice(0), [info, keyRead])
  assert.equal(pds.stats.calls - before, 6)
  // Measure the extra pinned request that an unchanged refresh used to issue.
  const baseline = await openBookmarkSnapshot(options, recovery, signal)
  const deltaPage = await baseline.client.bookmarks.page({
    after: baseline.client.collections.get('bookmarks'),
  })
  assert.deepEqual(deltaPage.items, [])
  assert.deepEqual(requests.splice(0), [info, keyRead, read])
  assert.equal(pds.stats.calls - before - 6, 9)
  controller.abort()
  await assert.rejects(current.api.reorder('toolbar', []), { name: 'AbortError' })
  assert.deepEqual(requests, [])
})
