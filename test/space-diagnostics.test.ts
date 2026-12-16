import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as events from '../src/core/log.ts'
import type { RequestContext } from '../src/http/context.ts'
import { collection, ref } from '../src/space/personal.ts'
import { ProviderFailure, remote, remoteFailure } from '../src/space/remote.ts'
import { withSpace } from '../src/sync/execute.ts'

const user = {
  did: 'did:plc:abcdefghijklmnopqrstuvwx',
  kid: 'private-key',
  generation: 'a'.repeat(43),
  grant: 'private-grant',
}

async function failed(restore: () => Promise<unknown>, expected: Error | { status: number }) {
  const c = {
    db: { lockSignal() {}, async get() {}, async set() {} },
    getRemote: remote,
    oauth: { restore },
    req: { method: 'POST' },
    timings: {},
  } as unknown as RequestContext
  const log = vi.spyOn(events, 'log')
  try {
    await assert.rejects(
      withSpace(c, user, {}, async () => assert.fail()),
      expected,
    )
    const entry = log.mock.calls[0][0]
    assert.equal(entry.event, 'space')
    assert.equal(entry.status, 503)
    assert.doesNotMatch(JSON.stringify(entry), /private|did:plc|head-/)
    return entry
  } finally {
    log.mockRestore()
  }
}

test('wrapped restore failures report a bounded network category without exposing errors', async () => {
  const cause = Object.assign(new Error('private endpoint'), { code: 'ECONNRESET' })
  const error = new Error('private token', { cause })
  const entry = await failed(async () => {
    throw error
  }, error)
  assert.equal(entry.failure_stage, 'restore')
  assert.equal(entry.remote_network, 'reset')
  assert.equal(entry.calls, 0)
})

test('the failing parallel head read retains upstream status even for non-JSON responses', async () => {
  const entry = await failed(
    async () => ({
      did: user.did,
      async fetchHandler(path: string) {
        if (path.includes('head-')) return new Response('private gateway page', { status: 502 })
        if (path.includes('generation'))
          return Response.json({
            value: { $type: collection, version: 1, digest: user.generation },
          })
        return Response.json({
          space: ref(user.did),
          policy: { $type: 'com.atproto.personalspace.policy' },
        })
      },
    }),
    { status: 503 },
  )
  assert.equal(entry.calls, 3)
  assert.equal(entry.failure_stage, 'snapshot')
  assert.equal(entry.remote_op, 'head')
  assert.equal(entry.remote_failure, 'decode')
  assert.equal(entry.remote_status, 502)
})

test('a provider rejection keeps its original classification and never replays a write', async () => {
  let writes = 0
  const call = await remote(
    {
      restore: async () => ({
        did: user.did,
        async fetchHandler() {
          writes++
          return new Response(null, { status: 429 })
        },
      }),
    } as unknown as Parameters<typeof remote>[0],
    user.did,
  )
  await assert.rejects(call('applyWrites', {}), (error) => {
    assert.ok(error instanceof ProviderFailure)
    assert.equal(error.reason, 'rate')
    assert.equal(remoteFailure(error)?.remote_status, 429)
    assert.equal(remoteFailure(error)?.remote_op, 'writes')
    return true
  })
  assert.equal(writes, 1)
})
