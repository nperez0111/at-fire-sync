import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as events from '../src/core/log.ts'
import type { Store } from '../src/core/store.ts'
import * as transport from '../src/core/transport.ts'
import type { RequestContext } from '../src/http/context.ts'
import { measureOAuth, oauthFetch, oauthLock, restoreMetrics } from '../src/oauth/restore.ts'
import { collection, ref } from '../src/space/personal.ts'
import { ProviderFailure, remote, remoteFailure } from '../src/space/remote.ts'
import { withSpace } from '../src/sync/execute.ts'
import { initialized } from './support/generation.ts'

const user = {
  did: 'did:plc:abcdefghijklmnopqrstuvwx',
  kid: 'private-key',
  generation: 'a'.repeat(43),
  grant: 'private-grant',
}

async function failed(
  restore: () => Promise<unknown>,
  expected: Error | { status: number },
  readOnly = false,
) {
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
      withSpace(c, user, { readOnly }, async () => assert.fail()),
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
  assert.ok(!('snapshot_policy_ms' in entry))
  assert.ok(!('snapshot_generation_ms' in entry))
  assert.ok(!('snapshot_head_ms' in entry))
  assert.equal(entry.publish_calls, 0)
  assert.equal(entry.publish_fetches, 0)
  assert.equal(entry.publish_headers_ms, 0)
  assert.equal(entry.publish_body_ms, 0)
})

test('reads omit publication fetch diagnostics', async () => {
  const error = new Error('private')
  const entry = await failed(
    async () => {
      throw error
    },
    error,
    true,
  )
  assert.equal(entry.operation, 'read')
  assert.ok(!Object.keys(entry).some((key) => key.startsWith('publish_fetch')))
})

test('restore measures lock wait separately and retains a timeout hidden by the SDK', async () => {
  let elapsed = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
  const db = {
    async locked(key: string, run: () => unknown) {
      assert.equal(key, 'private lock')
      elapsed += 4
      return run()
    },
  } as Store
  const timeout = new Error('private', { cause: new DOMException('private', 'TimeoutError') })
  const sdk = new Error('private SDK failure')
  const fetch = vi.spyOn(transport, 'secureFetch').mockImplementation(async () => {
    elapsed += 10000
    throw timeout
  })
  try {
    const entry = await failed(
      () =>
        oauthLock(db, 'private lock', async () => {
          await assert.rejects(oauthFetch('https://private.invalid'), (e) => e === timeout)
          throw sdk
        }),
      sdk,
    )
    assert.equal(entry.failure_stage, 'restore')
    assert.equal(entry.remote_network, undefined)
    assert.equal(entry.restore_lock_ms, 4)
    assert.equal(entry.restore_fetches, 1)
    assert.equal(entry.restore_fetch_rejected, 1)
    assert.equal(entry.restore_fetch_non_2xx, 0)
    assert.equal(entry.restore_fetch_max_ms, 10000)
    assert.equal(entry.restore_fetch_timeout, true)
    assert.equal(entry.restore_fetch_dns_timeout, false)
    assert.equal(entry.restore_fetch_pending, 0)
  } finally {
    fetch.mockRestore()
    clock.mockRestore()
  }
})

test.each([
  { code: 'ETIMEOUT', depth: 4, timeout: true, dns: true },
  { code: 'ETIMEOUT', depth: 5, timeout: false, dns: false },
  { code: 'ETIMEDOUT', depth: 2, timeout: true, dns: false },
])('restore classifies $code at error $depth', async ({ code, depth, timeout, dns }) => {
  let error: Error = Object.assign(new Error('private endpoint'), { code })
  for (let i = 1; i < depth; i++) error = new Error('private wrapper', { cause: error })
  const fetch = vi.spyOn(transport, 'secureFetch').mockRejectedValue(error)
  try {
    const entry = await failed(() => oauthFetch('https://private.invalid'), error)
    assert.equal(remoteFailure(error)?.remote_op, 'restore')
    assert.equal(entry.remote_network, code === 'ETIMEDOUT' ? 'timeout' : undefined)
    assert.equal(entry.restore_fetch_timeout, timeout)
    assert.equal(entry.restore_fetch_dns_timeout, dns)
  } finally {
    fetch.mockRestore()
  }
})

test.each([502, 200])(
  'restore records HTTP %i separately from a later SDK failure',
  async (status) => {
    const response = new Response('private body', { status })
    const fetch = vi.spyOn(transport, 'secureFetch').mockResolvedValue(response)
    const sdk = new Error('private SDK failure')
    try {
      const entry = await failed(async () => {
        assert.equal(await oauthFetch('https://private.invalid'), response)
        assert.equal(response.bodyUsed, false)
        throw sdk
      }, sdk)
      assert.equal(entry.restore_fetches, 1)
      assert.equal(entry.restore_fetch_rejected, 0)
      assert.equal(entry.restore_fetch_non_2xx, status === 502 ? 1 : 0)
      assert.equal(entry.restore_fetch_pending, 0)
    } finally {
      fetch.mockRestore()
    }
  },
)

test('a successful restore counts the nonce challenge and excludes later snapshot fetches', async () => {
  const challenge = Response.json(
    { error: 'use_dpop_nonce' },
    { status: 400, headers: { 'DPoP-Nonce': 'private nonce' } },
  )
  const fetch = vi
    .spyOn(transport, 'secureFetch')
    .mockResolvedValueOnce(challenge)
    .mockResolvedValueOnce(new Response())
    .mockResolvedValue(new Response(null, { status: 503 }))
  const timeout = new DOMException('private', 'TimeoutError')
  try {
    const entry = await failed(async () => {
      assert.equal(await oauthFetch('https://private.invalid'), challenge)
      assert.ok((await oauthFetch('https://private.invalid')).ok)
      return {
        did: user.did,
        async fetchHandler() {
          await oauthFetch('https://private.invalid')
          throw timeout
        },
      }
    }, timeout)
    assert.equal(entry.failure_stage, 'snapshot')
    assert.equal(entry.publish_fetches, 0)
    assert.equal(entry.restore_fetches, 2)
    assert.equal(entry.restore_fetch_rejected, 0)
    assert.equal(entry.restore_fetch_non_2xx, 1)
    assert.equal(entry.restore_fetch_timeout, false)
    assert.ok(fetch.mock.calls.length > 2)
  } finally {
    fetch.mockRestore()
  }
})

test('publication caps pending fetches per call and aggregates across calls', async () => {
  let elapsed = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
  const pending = Promise.withResolvers<Response>()
  const error = new Error('private')
  const fetch = vi
    .spyOn(transport, 'secureFetch')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockRejectedValueOnce(error)
    .mockResolvedValue(new Response())
  try {
    const metrics = restoreMetrics()
    const send = () => oauthFetch('https://private.invalid')
    let late!: Promise<Response>
    await measureOAuth('publish', metrics, async () => {
      late = send().catch(send)
      elapsed += 15
    })
    elapsed += 100
    await measureOAuth('publish', metrics, async () => {
      const challenge = send()
      elapsed += 5
      assert.equal((await challenge).status, 401)
      await assert.rejects(send(), (cause) => cause === error)
      pending.reject(error)
      await late
    })
    assert.equal(fetch.mock.calls.length, 4)
    assert.deepEqual(metrics, {
      ...restoreMetrics(),
      restore_fetches: 3,
      restore_fetch_max_ms: 15,
      restore_fetch_pending: 1,
      restore_fetch_non_2xx: 1,
      restore_fetch_rejected: 1,
    })
  } finally {
    fetch.mockRestore()
    clock.mockRestore()
  }
})

test.each(['rejection', 'non-2xx'])('overlapping restores ignore late %s', async (outcome) => {
  let elapsed = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
  const pending = Promise.withResolvers<Response>()
  const deadline = Promise.withResolvers<never>()
  const fetch = vi
    .spyOn(transport, 'secureFetch')
    .mockResolvedValue(new Response())
    .mockReturnValueOnce(pending.promise)
  try {
    const first = restoreMetrics()
    const second = restoreMetrics()
    let late!: Promise<Response>
    const result = measureOAuth('restore', first, () => {
      late = oauthFetch('https://private.invalid').catch(() =>
        oauthFetch('https://private.invalid'),
      )
      return Promise.race([late, deadline.promise])
    })
    elapsed = 10
    await measureOAuth('restore', second, async () => {
      const request = oauthFetch('https://private.invalid')
      elapsed += 5
      await request
    })
    assert.deepEqual(second, { ...restoreMetrics(), restore_fetches: 1, restore_fetch_max_ms: 5 })
    deadline.reject(new Error('deadline'))
    await assert.rejects(result, /deadline/)
    const snapshot = {
      ...restoreMetrics(),
      restore_fetches: 1,
      restore_fetch_max_ms: 15,
      restore_fetch_pending: 1,
    }
    assert.deepEqual(first, snapshot)
    elapsed += 100
    if (outcome === 'rejection') pending.reject(new DOMException('private', 'TimeoutError'))
    else pending.resolve(new Response(null, { status: 502 }))
    await late
    assert.equal(fetch.mock.calls.length, outcome === 'rejection' ? 3 : 2)
    assert.deepEqual(first, snapshot)
  } finally {
    fetch.mockRestore()
    clock.mockRestore()
  }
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
  assert.ok(!('snapshot_head_ms' in entry))
  assert.equal(entry.remote_failure, 'decode')
  assert.equal(entry.remote_status, 502)
})

test.each([
  { scenario: 'acknowledged', outcome: undefined, attempts: 0 },
  { scenario: 'exact', outcome: 'recovered', attempts: 1 },
  { scenario: 'rejected exact', outcome: 'recovered', attempts: 1, code: 'InvalidRequest' },
  {
    scenario: 'previous',
    outcome: 'mismatch',
    attempts: 1,
    code: 'RecordNotFound',
    revision: 'same_previous',
  },
  {
    scenario: 'competing',
    outcome: 'mismatch',
    attempts: 1,
    code: 'RecordAlreadyExists',
    revision: 'other_attempt_version',
  },
  { scenario: 'later', outcome: 'mismatch', attempts: 1, code: 'other', revision: 'later' },
  { scenario: 'bad prefix', outcome: 'mismatch', attempts: 1, revision: 'other' },
  { scenario: 'bad version', outcome: 'mismatch', attempts: 1, revision: 'other' },
  { scenario: 'previous version only', outcome: 'mismatch', attempts: 1, revision: 'other' },
  { scenario: 'missing', outcome: 'missing', attempts: 1 },
  { scenario: 'extra field', outcome: 'mismatch', attempts: 1, revision: 'same_attempt' },
  { scenario: 'gateway', outcome: 'failed', attempts: 1, failure: 'decode' },
  { scenario: 'read reset', outcome: 'failed', attempts: 1, failure: 'fetch', network: 'reset' },
  { scenario: 'write reset', outcome: 'failed', attempts: 1, failure: 'fetch', network: 'timeout' },
  { scenario: 'lock lost', outcome: 'failed', attempts: 1, failure: 'cancelled' },
  { scenario: 'retry exact', outcome: 'recovered', attempts: 2 },
  { scenario: 'retry missing', outcome: 'missing', attempts: 2 },
  { scenario: 'retry extra field', outcome: 'mismatch', attempts: 2, revision: 'same_attempt' },
  { scenario: 'retry gateway', outcome: 'failed', attempts: 2, failure: 'decode' },
  {
    scenario: 'retry timeout',
    outcome: 'failed',
    attempts: 2,
    failure: 'fetch',
    network: 'timeout',
  },
  { scenario: 'retry lock lost', outcome: 'failed', attempts: 2, failure: 'cancelled' },
  { scenario: 'retry deadline', outcome: 'failed', attempts: 2, failure: 'timeout' },
  { scenario: 'budget exhausted', outcome: 'failed', attempts: 2, failure: 'timeout' },
])(
  'batch commit diagnostics: $scenario',
  async ({ scenario, outcome, attempts, failure, network, code, revision }) => {
    const records = initialized(user.did, user.kid)
    const generation = records.get('generation').value.digest
    const reset = Object.assign(new Error('private'), { code: 'ECONNRESET' })
    const timeout = () => new DOMException('private', 'TimeoutError')
    const error = new Error('private write', {
      cause: scenario === 'write reset' ? reset : timeout(),
    })
    const lock = new AbortController()
    const cap = vi.spyOn(AbortSignal, 'timeout')
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    let writes = 0
    let operations = 0
    let checks = 0
    let elapsed = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
    const log = vi.spyOn(events, 'log')
    const fetch = vi.spyOn(transport, 'secureFetch')
    try {
      fetch.mockImplementation(async (input, init) => {
        const path = String(input)
        if (path === 'challenge') return new Response(null, { status: 401 })
        const key = new URL(path, 'https://example.org').searchParams.get('rkey')
        // Stagger the three starts; all responses resolve after the last starts.
        if (!writes && !path.includes('applyWrites')) elapsed += 10
        if (path.includes('getSpace'))
          return Response.json({
            space: ref(user.did),
            policy: { $type: 'com.atproto.personalspace.policy' },
          })
        if (path.includes('applyWrites')) {
          writes++
          elapsed += attempts ? 10005 : 9000
          const batch = JSON.parse(String(init?.body)).writes
          operations += batch.length
          if (scenario !== 'previous')
            for (const { rkey, value } of batch) if (value) records.set(rkey, { value })
          if (code)
            return Response.json(
              { error: code === 'other' ? 'InvalidRequest private' : code, message: 'private' },
              { status: 400 },
            )
          if (!attempts)
            return new Response(
              new ReadableStream(
                {
                  pull(controller) {
                    elapsed += 1005
                    controller.enqueue(new TextEncoder().encode('{}'))
                    controller.close()
                  },
                },
                { highWaterMark: 0 },
              ),
            )
          throw error
        }
        assert.ok(key)
        const record = records.get(key)
        if (writes) {
          checks++
          assert.match(key, /^head-/)
          if (checks === 1 && attempts === 2) {
            elapsed += 10000
            if (scenario === 'budget exhausted') now.mockReturnValue(Date.now() + 45000)
            throw timeout()
          }
          elapsed += checks === 1 ? 3450 : 500
          if (scenario.endsWith('lock lost') || scenario === 'retry deadline') {
            const signal = init?.signal
            assert.ok(signal)
            if (scenario.endsWith('lock lost')) lock.abort()
            await new Promise<void>((resolve) => {
              if (signal.aborted) resolve()
              else signal.addEventListener('abort', () => resolve(), { once: true })
            })
            throw signal.reason
          }
          if (network === 'reset') throw reset
          if (network === 'timeout') throw timeout()
          if (failure === 'decode') return new Response('private gateway', { status: 502 })
          if (outcome === 'missing')
            return Response.json({ error: 'RecordNotFound' }, { status: 404 })
          if (scenario.endsWith('extra field')) record.value.extra = 'private'
          if (scenario === 'competing') record.value.prefix = 'f'.repeat(64)
          if (scenario === 'later') record.value.version++
          if (scenario === 'bad prefix') record.value.prefix = 'private'
          if (scenario === 'bad version') record.value.version = 3.5
          if (scenario === 'previous version only') record.value.version--
        }
        return Response.json(record)
      })
      const c = {
        db: { lockSignal() {} },
        getRemote: (oauth: Parameters<typeof remote>[0]) => remote(oauth, user.did, lock.signal),
        oauth: {
          restore: async () => ({
            did: user.did,
            async fetchHandler(path: string, init?: RequestInit) {
              if (path.includes('applyWrites')) await oauthFetch('challenge')
              return oauthFetch(path, init)
            },
          }),
        },
        req: { method: 'POST' },
        res: { statusCode: 200 },
        timings: {},
      } as unknown as RequestContext
      const item = { id: 'private-id', payload: 'private-content', modified: 1 }
      const result = withSpace(
        c,
        { ...user, generation, grant: undefined },
        { collection: 'tabs', ids: [item.id] },
        (store) => store.commit(1, attempts ? new Map() : new Map([[item.id, item]])),
      )
      const success = !attempts || outcome === 'recovered'
      if (success) await result
      else if (code) await assert.rejects(result, { reason: 'unavailable', providerStatus: 400 })
      else await assert.rejects(result, (cause) => cause === error)
      assert.equal(writes, 1)
      assert.equal(checks, scenario === 'budget exhausted' ? 1 : attempts)
      assert.deepEqual(cap.mock.calls, attempts === 2 ? [[2000]] : [])
      const entry = log.mock.calls[0][0]
      assert.equal(entry.event, 'space')
      assert.equal(entry.status, success ? 200 : 503)
      assert.equal(entry.snapshot_ms, 30)
      assert.equal(entry.snapshot_policy_ms, 30)
      assert.equal(entry.snapshot_generation_ms, 20)
      assert.equal(entry.snapshot_head_ms, 10)
      assert.equal(entry.publish_ms, 10005)
      assert.equal(entry.publish_headers_ms, attempts ? 10005 : 9000)
      assert.equal(entry.publish_body_ms, attempts ? 0 : 1005)
      assert.equal(entry.publish_calls, 1)
      assert.equal(entry.restore_fetches, 0)
      assert.equal(entry.publish_fetches, 2)
      assert.equal(entry.publish_fetch_max_ms, attempts ? 10005 : 9000)
      assert.equal(entry.publish_fetch_rejected, attempts && !code ? 1 : 0)
      assert.equal(entry.publish_fetch_non_2xx, code ? 2 : 1)
      assert.equal(entry.publish_fetch_pending, 0)
      assert.equal(entry.publish_creates, operations - 2)
      assert.equal(entry.publish_updates, 1)
      assert.equal(entry.publish_deletes, 1)
      assert.equal(entry.verify_attempts, attempts || undefined)
      assert.equal(entry.verify_revision, revision)
      assert.equal(entry.commit_write_error, code)
      assert.equal(entry.remote_write_error, success ? undefined : code)
      assert.doesNotMatch(
        JSON.stringify(entry),
        /private|did:plc|head-|manifest|prefix|[a-f0-9]{64}/,
      )
      if (!checks) {
        assert.ok(entry.publish_creates > 1)
        assert.equal(entry.calls, 4)
        assert.equal(entry.chunk_gets, 0)
        assert.equal(entry.verify_outcome, undefined)
        assert.equal(entry.verify_ms, undefined)
        return
      }
      assert.equal(
        entry.commit_network,
        code ? undefined : scenario === 'write reset' ? 'reset' : 'timeout',
      )
      assert.equal(entry.commit_failure, code ? 'http' : 'fetch')
      assert.equal(entry.verify_ms, elapsed - entry.snapshot_ms - entry.publish_ms)
      assert.equal(entry.verify_outcome, outcome)
      assert.equal(entry.remote_op, success ? undefined : 'writes')
      assert.equal(entry.verify_failure, failure)
      assert.equal(entry.verify_network, network)
      assert.equal(entry.verify_status, failure === 'decode' ? 502 : undefined)
    } finally {
      now.mockRestore()
      fetch.mockRestore()
      cap.mockRestore()
      clock.mockRestore()
      log.mockRestore()
    }
  },
)

test.each([
  ['getRecord', 400, 'http'],
  ['applyWrites', 409, 'http'],
  ['applyWrites', 400, 'decode'],
] as const)('no write error for %s %i %s', async (op, status, failure) => {
  const fetchHandler = async () =>
    failure === 'decode'
      ? new Response('private', { status })
      : Response.json({ error: 'RecordNotFound' }, { status })
  const call = await remote(
    { restore: async () => ({ did: user.did, fetchHandler }) } as unknown as Parameters<
      typeof remote
    >[0],
    user.did,
  )
  await assert.rejects(call(op, {}), (error) => {
    const trace = remoteFailure(error)
    assert.equal(trace?.remote_failure, failure)
    assert.equal(trace?.remote_write_error, undefined)
    return true
  })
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
