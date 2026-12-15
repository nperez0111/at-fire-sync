import { expect, test } from 'vitest'
import { testApp, browserCookie, pageHeaders } from './app.ts'
import { hash } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { keys } from '../src/core/keys.ts'
import { generationDigest } from '../src/space/generation.ts'
import { collection } from '../src/space/personal.ts'
import { dashboard } from '../src/ui/settings.tsx'

test.each([
  [2, 409],
  ['marker-only', 409],
  ['sentinel-only', 503],
  [99, 409],
  ['2', 503],
  [undefined, 503],
] as const)('head format %s blocks enrollment without replacing data', async (format, status) => {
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
      if (format === 'marker-only' || format === 'sentinel-only')
        return format === 'sentinel-only' && args.rkey === `head-${hash(kid)}-1`
          ? { value: { $type: collection, version: 1 } }
          : null
      return { value: { $type: collection, format, version: 9 } }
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
  expect(response.status).toBe(status)
  if (status === 409) expect(await response.json()).toEqual({ code: 'unsupported_format' })
  expect(reads).toEqual([
    'getRecord:generation',
    `getRecord:head-${hash(kid)}`,
    ...(format === 'marker-only' || format === 'sentinel-only'
      ? [`getRecord:head-${hash(kid)}-1`]
      : []),
  ])
  expect(await db.get(keys.link(did))).toBeUndefined()
  expect(await db.get(keys.retainedSpace(did))).toEqual(
    format === 2 || format === 'marker-only'
      ? {
          did,
          kid,
          origin,
          generation: generationDigest(did, kid, proof),
        }
      : undefined,
  )
  await db.close()
})

test('a blocked device recommends recovery instead of resetting the Space', () => {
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
  expect(page).toContain('recovering your Space')
  expect(page).not.toContain('Review reset options')
  expect(page).not.toContain('Choose Sync Now')
})
