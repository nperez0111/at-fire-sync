import { expect, test } from 'vitest'
import { testApp, browserCookie, pageHeaders } from './app.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { keys } from '../src/core/keys.ts'
import { generationDigest } from '../src/space/generation.ts'
import { collection } from '../src/space/personal.ts'
import { dashboard } from '../src/ui/settings.tsx'

test('a different snapshot format blocks enrollment without replacing any data', async () => {
  const origin = 'https://sync.example.org'
  const did = 'did:plc:abcdefghijklmnopqrstuvwx'
  const kid = '1700000000000-abcdefghijklmnopqrstuv'
  const proof = hash('proof')
  const db = new Store(':memory:')
  const reads: string[] = []
  const app = testApp(db, origin, {
    getRemote: async () => async (op, args) => {
      if (op === 'getSpace')
        return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      reads.push(`${op}:${args.rkey}`)
      if (args.rkey === 'generation')
        return {
          value: { $type: collection, version: 1, digest: generationDigest(did, kid, proof) },
        }
      return { value: { $type: collection, format: 2, version: 9 } }
    },
  })
  const headers = pageHeaders(origin, did, await browserCookie(db, did))
  const { transaction } = await (await app.request('/begin', { method: 'POST', headers })).json()
  const response = await app.request('/finish', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      transaction,
      kid,
      proof,
      challenge: hash('challenge'),
      jwe: 'encrypted',
    }),
  })
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ code: 'unsupported_format' })
  expect(reads).toEqual(['getRecord:generation', `getRecord:head-${hash(kid)}`])
  expect(await db.get(keys.link(did))).toBeUndefined()
  await db.close()
})

test('a blocked device points to an explicit reset and explains the consequences', () => {
  const page = String(
    dashboard({
      name: 'Firefox',
      did: 'did:example:alice',
      linked: true,
      clientsFirst: false,
      welcome: false,
      devices: [],
      status: { error: 'format', lastFailure: 123 },
    }),
  )
  expect(page).toContain('erases the synced copy')
  expect(page).toContain('href="/reset"')
  expect(page).not.toContain('Choose Sync Now')
})
