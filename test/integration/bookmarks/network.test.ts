import assert from 'node:assert/strict'
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
import { importRecoveryKey, type SyncStorageOptions } from '../../../packages/client/index.ts'
import { bookmarkSource, openBookmarkSnapshot } from '../../../src/client/bookmark-source.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'

test('bookmark saves reuse only pinned ciphertext and refresh skips empty deltas', async () => {
  const db = new Store(':memory:')
  try {
    const did = 'did:plc:abcdefghijklmnopqrstuvwx'
    const origin = 'https://storage.example.org'
    const root = randomBytes(64)
    const recovery = await importRecoveryKey('1700000000000-' + root.toString('base64url'))
    const { keyId } = recovery
    const iv = randomBytes(16)
    const cipher = createCipheriv('aes-256-cbc', root.subarray(0, 32), iv)
    const bundle = {
      id: 'keys',
      default: [randomBytes(32).toString('base64'), randomBytes(32).toString('base64')],
    }
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(bundle)),
      cipher.final(),
    ]).toString('base64')
    const hmac = createHmac('sha256', root.subarray(32)).update(ciphertext).digest('hex')
    const keys = {
      id: 'keys',
      modified: 1,
      payload: JSON.stringify({ IV: iv.toString('base64'), ciphertext, hmac }),
    }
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
    const pds = space(did, keyId)
    await pds.seed({
      modified: 1,
      collections: {
        ':crypto': { modified: 1, items: { ':keys': keys } },
        ':bookmarks': {
          modified: 1,
          items: {
            ':toolbar': { modified: 1, ...(await crypto.encrypt('bookmarks', folder)) },
            ':example_link': { modified: 1, ...(await crypto.encrypt('bookmarks', link)) },
          },
        },
      },
    })
    const app = testApp(db, origin, { getRemote: async () => pds.call })
    const headers = {
      ...pageHeaders(origin, did, await browserCookie(db, did)),
      'x-bookmark-library': '1',
      'x-sync-key-id': keyId,
      'x-sync-proof': hash('proof'),
    }
    const requests: string[] = []
    const options: SyncStorageOptions = {
      did,
      keyId,
      async request(path, init) {
        requests.push(`${init.method} ${path.split('?')[0]}`)
        return app.request('/api/bookmarks' + path, {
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
  } finally {
    await db.close()
  }
})
