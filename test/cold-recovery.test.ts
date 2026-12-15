import assert from 'node:assert/strict'
import { test } from 'vitest'
import { hash, mac, random, sessionKeys } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { now } from '../src/core/time.ts'
import { desktopClient } from '../src/firefox/identity.ts'
import type { Collection } from '../src/space/snapshot.ts'
import { browserCookie, pageHeaders, result, testApp } from './app.ts'
import { counters, space } from './benchmark.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const kid = '1700000000000-abcdefghijklmnopqrstuv'
const origin = 'https://recovered.example'
const rows = 6144
const live = 4096
const mib = 1024 * 1024

function payload(i: number) {
  return i % 3 === 0 ? `expired-${i}` : hash(String(i)).repeat(192)
}

async function seededSpace(time: number) {
  const client = space(did, kid)
  const items: Collection['items'] = {}
  for (let i = 1; i <= rows; i++) {
    const id = String(i)
    const expires = i % 3 === 0 ? time - i : time + 86400 + i
    items[':' + id] = { id, modified: i, payload: payload(i), expires }
  }
  await client.seed({ modified: rows, collections: { ':history': { modified: rows, items } } })
  return client
}

async function login(db: Store, app: ReturnType<typeof testApp>) {
  const cookie = await browserCookie(db, did)
  const post = async (path: string, data: object, authorization = '') =>
    result(
      await app.request(path, {
        method: 'POST',
        headers: { ...pageHeaders(origin, did, cookie), authorization },
        body: JSON.stringify(data),
      }),
    )
  const verifier = random()
  async function finish(proof: string) {
    const { transaction } = await post('/begin', {})
    return post('/finish', { transaction, kid, proof, challenge: hash(verifier), jwe: 'opaque' })
  }
  await assert.rejects(finish(hash('wrong')), { status: 409 })
  assert.equal(await db.get(keys.link(did)), undefined)
  const { code, sessionToken } = await finish(hash('proof'))
  const access = await post(
    '/v1/oauth/token',
    {
      client_id: desktopClient,
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
    },
    'Bearer fxs_' + sessionKeys(sessionToken).id,
  )
  const token = await result(
    await app.request('/1.0/sync/1.5', {
      headers: { authorization: 'Bearer ' + access.access_token, 'x-keyid': kid },
    }),
  )
  return (suffix: string, data?: object) => {
    const method = data ? 'PUT' : 'GET'
    const path = `/1.5/${token.uid}/storage/history${suffix}`
    const ts = now()
    const nonce = random()
    const signature = mac(
      token.key,
      `hawk.1.header\n${ts}\n${nonce}\n${method}\n${path}\nrecovered.example\n443\n\n\n`,
    )
    const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
    return app.request(path, {
      method,
      headers: { authorization, accept: data ? 'application/json' : 'application/newlines' },
      body: JSON.stringify(data),
    })
  }
}

test(
  'after DB loss, a fresh login downloads over 32 MiB of live history and edits one record',
  { timeout: 30000 },
  async () => {
    // Only the Space survives. No prior Store, link, or reader warms the chunk cache.
    const time = now()
    const client = await seededSpace(time)
    const db = new Store(':memory:')
    try {
      const app = testApp(db, origin, { getRemote: async () => client.call })
      const request = await login(db, app)
      assert.equal(client.stats.chunks, 0)
      const response = await request('?full=1')
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('x-weave-records'), String(live))
      assert.equal(response.headers.get('x-weave-next-offset'), null)
      let next = rows
      let bytes = 0
      for await (const chunk of response.body!) {
        bytes += chunk.byteLength
        const text = Buffer.from(chunk).toString()
        assert.ok(text.endsWith('\n'))
        for (const line of text.trimEnd().split('\n')) {
          if (next % 3 === 0) next--
          assert.deepEqual(JSON.parse(line), {
            id: String(next),
            modified: next,
            payload: payload(next),
          })
          next--
        }
      }
      assert.equal(next, 0)
      assert.ok(bytes > 32 * mib)
      assert.ok(client.stats.readBytes > 32 * mib)
      assert.equal(client.stats.writtenBytes, 0)

      Object.assign(client.stats, counters())
      const edited = rows / 2 + 1
      const modified = await result(await request('/' + edited, { payload: 'updated' }))
      assert.ok(modified > rows)
      assert.ok(client.stats.readBytes < mib)
      assert.ok(client.stats.writtenBytes > 0 && client.stats.writtenBytes < mib)

      // Reconstruct from PDS records without a cache namespace, including the expiry index.
      const { state, summary } = await client.verify()
      const history = state.collections[':history']
      assert.equal(history.modified, modified)
      assert.equal(summary.collections.history.count, live)
      assert.equal(
        summary.collections.history.bytes,
        (live - 1) * payload(1).length + 'updated'.length,
      )
      for (let i = 1; i <= rows; i++) {
        const row = history.items[':' + i]
        // Repacking a touched page can discard expired rows.
        if (i % 3 === 0 && !row) continue
        assert.equal(row.payload, i === edited ? 'updated' : payload(i))
        assert.equal(row.modified, i === edited ? modified : i)
        assert.equal(row.expires, i % 3 === 0 ? time - i : time + 86400 + i)
      }
    } finally {
      await db.close()
    }
  },
)
