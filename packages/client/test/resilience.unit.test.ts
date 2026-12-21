import assert from 'node:assert/strict'
import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { test } from 'vitest'
import { parseInspectorJson } from '../inspector-json.ts'
import {
  createClient,
  deriveKeyId,
  importRecoveryKey,
  type Snapshot,
  type StoredRecord,
} from '../index.ts'

const root = randomBytes(64)
const saved = '1700000000000-' + root.toString('base64url')

function seal(key: Buffer, id: string, text: string, modified: number): StoredRecord {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv)
  const ciphertext = Buffer.concat([cipher.update(text), cipher.final()]).toString('base64')
  const hmac = createHmac('sha256', key.subarray(32)).update(ciphertext).digest('hex')
  return { id, modified, payload: JSON.stringify({ IV: iv.toString('base64'), ciphertext, hmac }) }
}

test('inspector can reject ambiguous plaintext before normal decoding loses duplicate keys', async () => {
  const key = randomBytes(64)
  const bundle = {
    id: 'keys',
    default: [key.subarray(0, 32).toString('base64'), key.subarray(32).toString('base64')],
  }
  const recovery = await importRecoveryKey(saved)
  const keys = await recovery.openKeys(seal(root, 'keys', JSON.stringify(bundle), 1))
  const row = seal(key, 'a', '{"id":"a","field":"private","field":2}', 1)
  assert.deepEqual(await keys.decrypt('custom', row), { id: 'a', field: 2 })
  await assert.rejects(keys.decrypt('custom', row, parseInspectorJson), {
    message: 'Invalid encrypted Sync record',
  })
  const valid = seal(key, 'a', '{"id":"a","field":2}', 1)
  assert.deepEqual(await keys.decrypt('custom', valid, parseInspectorJson), { id: 'a', field: 2 })
  await assert.rejects(keys.decrypt('custom', { ...valid, id: 'b' }, parseInspectorJson))
})

async function fixture(page: Snapshot['page']) {
  const recoveryKey = await importRecoveryKey(saved)
  const keyId = await deriveKeyId(saved)
  assert.equal(recoveryKey.keyId, keyId)
  let revision = 0
  let keys: StoredRecord
  async function rotate() {
    const bundle = {
      id: 'keys',
      default: [randomBytes(32).toString('base64'), randomBytes(32).toString('base64')],
    }
    keys = seal(root, 'keys', JSON.stringify(bundle), ++revision)
    const crypto = await recoveryKey.openKeys(keys)
    return async (id: string, type = 'separator') => ({
      modified: 1,
      ...(await crypto.encrypt('bookmarks', { id, type, parentid: 'toolbar' })),
    })
  }
  const storage = {
    async open(id: string): Promise<Snapshot> {
      assert.equal(id, keyId)
      const current = keys
      return {
        did: 'did:plc:test',
        keyId,
        revision: String(revision),
        collections: new Map(),
        page,
        getMany: async () => new Map([['keys', current]]),
        commit: async () => assert.fail('Unexpected write'),
      }
    },
  }
  return { rotate, open: (signal?: AbortSignal) => createClient({ storage, recoveryKey, signal }) }
}

async function ids(rows: AsyncIterable<{ id: string }>) {
  const result = []
  for await (const row of rows) result.push(row.id)
  return result
}

const broken = { id: 'broken', modified: 2, payload: '{}' }

test('one imported root opens fresh collection keys after rotation', async () => {
  const items: StoredRecord[] = []
  const { rotate, open } = await fixture(async () => ({ items }))
  const first = await rotate()
  items.push(await first('old'))
  assert.deepEqual(await ids((await open()).bookmarks.scan()), ['old'])
  const second = await rotate()
  items[0] = await second('new')
  assert.deepEqual(await ids((await open()).bookmarks.scan()), ['new'])
  await assert.rejects(open(AbortSignal.abort()), { name: 'AbortError' })
})

test('strict reads reject; tolerant scans skip only bad rows and count yielded rows across pages', async () => {
  const items: StoredRecord[] = []
  const { rotate, open } = await fixture(async (_, options) => {
    if (options?.cursor) return { items: items.slice(2) }
    return { items: items.slice(0, 2), next: 'more' }
  })
  const seal = await rotate()
  items.push(broken, await seal('bad-folder', 'folder'), await seal('b'), await seal('a'))
  const { bookmarks } = await open()
  await assert.rejects(ids(bookmarks.scan()), /Invalid encrypted Sync record/)
  await assert.rejects(bookmarks.page())
  const skipped: string[] = []
  const rows = bookmarks.scan({ limit: 2, concurrency: 8, onUnreadable: (id) => skipped.push(id) })
  assert.deepEqual(await ids(rows), ['b', 'a'])
  assert.deepEqual(skipped, ['broken', 'bad-folder'])
})

test('breaking a default scan leaves the next payload untouched; parallel scans defer callbacks', async () => {
  let reads = 0
  let pages = 0
  const items: StoredRecord[] = []
  const { rotate, open } = await fixture(async () => {
    pages++
    return { items, next: 'more' }
  })
  const seal = await rotate()
  items.push(await seal('first'), {
    ...broken,
    get payload() {
      reads++
      return '{}'
    },
  })
  const { bookmarks } = await open()
  for (const concurrency of [undefined, 2]) {
    for await (const row of bookmarks.scan({ concurrency, onUnreadable: () => assert.fail() })) {
      assert.equal(row.id, 'first')
      break
    }
    assert.equal(reads, concurrency ? 1 : 0)
  }
  assert.equal(pages, 2)
})

test('unreadable callbacks cannot mask cancellation, callback errors or storage failures', async () => {
  const failure = new Error('Storage unavailable')
  const { rotate, open } = await fixture(async (_, options) => {
    if (options?.cursor) throw failure
    return { items: [broken], next: 'more' }
  })
  await rotate()
  const { bookmarks } = await open()
  const controller = new AbortController()
  const reason = new Error('Locked')
  await assert.rejects(
    ids(
      bookmarks.scan({ signal: controller.signal, onUnreadable: () => controller.abort(reason) }),
    ),
    (error) => error === reason,
  )
  await assert.rejects(
    ids(
      bookmarks.scan({
        onUnreadable() {
          throw reason
        },
      }),
    ),
    (error) => error === reason,
  )
  await assert.rejects(ids(bookmarks.scan({ onUnreadable() {} })), (error) => error === failure)
})
