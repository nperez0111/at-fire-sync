import assert from 'node:assert/strict'
import type { Service } from '../../../src/app/service.ts'
import { hash } from '../../../src/core/crypto.ts'
import { keys } from '../../../src/core/keys.ts'
import { Store } from '../../../src/core/store.ts'
import { oauthClient } from '../../../src/oauth/client.ts'
import { collection, ref, scope } from '../../../src/space/personal.ts'

export const did = 'did:plc:abcdefghijklmnopqrstuvwx'

// Only the provider's JSON records survive an installation change. The OAuth
// callback, Space preflight, remote transport and application routes run normally.
export async function provider(
  origin: string,
  space = '[]',
  persist?: (data: string) => void,
  clientOrigin = origin,
) {
  const records = new Map<string, unknown>(JSON.parse(space))
  // A fresh fixture has no Space until Firefox connects. A replacement
  // installation inherits the original Space, including incomplete snapshots.
  let exists = records.size > 0
  const policy = { $type: 'com.atproto.personalspace.policy' }
  const db = new Store(':memory:')
  const session = {
    did,
    getTokenInfo: async () => ({ scope }),
    async fetchHandler(path: string, init: RequestInit) {
      const url = new URL(path, origin)
      const args = init.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams)
      if (url.pathname.endsWith('.createSpace')) {
        assert.equal(init.method, 'POST')
        assert.equal(`at:space/${did}/${args.spaceType}/${args.skey}`, ref(did))
        assert.deepEqual(args.policy, policy)
        assert.ok(!exists, 'Attempted to recreate the existing Firefox Space')
        exists = true
        return Response.json({ space: ref(did), policy })
      }
      assert.equal(args.space, ref(did))
      if (!exists) return Response.json({ error: 'SpaceNotFound' }, { status: 400 })
      if (url.pathname.endsWith('.getSpace')) return Response.json({ space: args.space, policy })
      assert.equal(args.repo, did)
      if (url.pathname.endsWith('.applyWrites')) {
        for (const w of args.writes) {
          assert.equal(w.collection, collection)
          if (w.$type.endsWith('#create') && records.has(w.rkey))
            return Response.json({ error: 'RecordAlreadyExists' }, { status: 400 })
        }
        for (const w of args.writes)
          if (w.value) records.set(w.rkey, w.value)
          else records.delete(w.rkey)
        persist?.(JSON.stringify([...records]))
        return Response.json({})
      }
      assert.equal(args.collection, collection)
      if (url.pathname.endsWith('.listRecords')) {
        const start = Number(args.cursor ?? 0)
        const end = start + Number(args.limit)
        return Response.json({
          records: [...records].slice(start, end).map(([rkey, value]) => ({
            collection,
            rkey,
            cid: hash(JSON.stringify(value)),
          })),
          cursor: end < records.size ? String(end) : undefined,
        })
      }
      assert.ok(url.pathname.endsWith('.getRecord'))
      return records.has(args.rkey)
        ? Response.json({ value: records.get(args.rkey) })
        : Response.json({ error: 'RecordNotFound' }, { status: 400 })
    },
  }
  const oauth = {
    jwks: (await oauthClient(db, clientOrigin, scope)).jwks,
    async authorize(handle: string, { state, prompt }: { state: string; prompt?: string }) {
      if (prompt === 'login') assert.equal(handle, did)
      // The selected suggestion is replaced before submitting the form.
      else
        assert.ok(
          handle === 'unlisted.example.org',
          'Unexpected handle submitted to the offline provider',
        )
      await db.set(keys.state('desktop'), { appState: state })
      return new URL('/callback?state=desktop', origin)
    },
    callback: async () => ({ session }),
    restore: async (account: string) => {
      assert.equal(account, did)
      return session
    },
  } as unknown as Service['oauth']
  return { db, records, oauth }
}

export async function installation(origin: string, space = '[]') {
  const { testApp } = await import('../../support/app.ts')
  const { db, records, oauth } = await provider(origin, space)
  const app = testApp(db, origin, { oauth })
  await db.set('state:fixture', { appState: 'flow' })
  await db.set(keys.loginFlow(hash('flow')), { started: Date.now() })
  const response = await app.request('/callback?state=fixture', {
    headers: { cookie: '__Host-flow=flow' },
  })
  assert.equal(response.headers.get('location'), '/connect')
  const cookie = response.headers.get('set-cookie')?.match(/__Host-session=[^;]+/)?.[0]
  assert.ok(cookie)
  return { app, db, cookie, origin, records, oauth }
}
