import assert from 'node:assert/strict'
import type { Service } from '../src/app/service.ts'
import { hash } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { collection, ref, scope } from '../src/space/personal.ts'
import { testApp } from './app.ts'

export const did = 'did:plc:abcdefghijklmnopqrstuvwx'

// Only the provider's JSON records survive an installation change. The OAuth
// callback, Space preflight, remote transport and application routes run normally.
export async function installation(
  origin: string,
  space = '[]',
  persist?: (data: string) => void,
  clientOrigin = origin,
) {
  const records = new Map<string, unknown>(JSON.parse(space))
  const db = new Store(':memory:')
  const session = {
    did,
    getTokenInfo: async () => ({ scope }),
    async fetchHandler(path: string, init: RequestInit) {
      const url = new URL(path, origin)
      const args = init.body ? JSON.parse(String(init.body)) : Object.fromEntries(url.searchParams)
      assert.equal(args.space, ref(did))
      if (url.pathname.endsWith('.getSpace'))
        return Response.json({
          space: args.space,
          policy: { $type: 'com.atproto.personalspace.policy' },
        })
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
      if (url.pathname.endsWith('.listRecords'))
        return Response.json({
          records: [...records.keys()].slice(0, args.limit).map((rkey) => ({ rkey })),
        })
      assert.ok(url.pathname.endsWith('.getRecord'))
      return records.has(args.rkey)
        ? Response.json({ value: records.get(args.rkey) })
        : Response.json({ error: 'RecordNotFound' }, { status: 400 })
    },
  }
  const oauth = {
    jwks: (await oauthClient(db, clientOrigin, scope)).jwks,
    callback: async () => ({ session }),
    restore: async (account: string) => {
      assert.equal(account, did)
      return session
    },
  } as unknown as Service['oauth']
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
