import { expect, test } from 'vitest'
import { testApp, browserCookie, pageHeaders } from '../../support/app.ts'
import { hash } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { keys } from '../../../src/core/keys.ts'
import { generationDigest } from '../../../src/space/generation.ts'
import { collection } from '../../../src/space/personal.ts'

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

test('settings identifies a blocked Space separately from transient failures', async () => {
  const db = new Store(':memory:')
  const did = 'did:example:alice'
  const origin = 'https://sync.example.org'
  try {
    const app = testApp(db, origin)
    const headers = { cookie: await browserCookie(db, did) }
    const status = { error: 'format', lastFailure: 123 }
    await db.set(keys.syncStatus(did), status)
    const response = await app.request('/api/settings', { headers })
    expect((await response.json()).status).toEqual({ ...status, spaceIssue: 'unavailable' })
  } finally {
    await db.close()
  }
})
