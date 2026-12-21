import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test, vi } from 'vitest'
import { spaceError } from '../../../src/client/space-error.ts'
import { createSession } from '../../../src/client/library/session.js'
import { prepareUnlock } from '../../../src/client/library-unlock.ts'

async function unlock(...responses: (Response | Error)[]) {
  const paths: string[] = []
  vi.stubGlobal('fetch', async (path: string) => {
    paths.push(path.split('?')[0])
    const response = responses.shift()
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('history', { replaceState() {} })
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('matchMedia', () => new EventTarget())
  let status = ''
  const session = createSession(
    {},
    () => {},
    (message: string) => {
      status = message
    },
  )
  try {
    const account = { did: 'did:plc:abcdefghijklmnopqrstuvwx', binding: 'test' }
    const { signal } = new AbortController()
    const raw = '1700000000000-' + randomBytes(64).toString('base64url')
    await assert.rejects(
      session.open(await prepareUnlock(account, raw, signal), signal),
      (error: Error) => {
        status ||= error.message
        return true
      },
    )
    assert.equal(responses.length, 0)
    assert.doesNotMatch(status, /private/)
    return { status, paths }
  } finally {
    session.dispose()
    vi.unstubAllGlobals()
  }
}

const info = '/api/bookmarks/info/collections'
const keys = '/api/bookmarks/storage/crypto'

test('bookmark unlock explains Space errors before generic sign-out and never retries conflicts', async () => {
  for (const [code, status, guidance] of [
    ['recovery_key_mismatch', 409, /saved key/],
    ['reset_in_progress', 403, /reset page/],
    ['missing_generation', 409, /generation/],
    ['space_not_found', 403, /connect Firefox/],
    ['unsupported_format', 409, /server version/],
    ['missing_snapshot', 503, /snapshot/],
    ['private', 409, /409.*account and server/],
    ['private', 403, /sign-in changed/],
  ] as const) {
    const result = await unlock(
      Response.json(
        { code, message: 'private' },
        {
          status,
          headers: { 'X-AT-Sync-Error': code },
        },
      ),
    )
    assert.deepEqual(result.paths, [info])
    assert.match(result.status, guidance)
  }
  assert.equal(await spaceError(Response.json({ code: 'constructor' }, { status: 409 })), undefined)
  assert.match((await unlock(new Response('private', { status: 409 }))).status, /409/)
})

test('bookmark unlock retries transient reads once and distinguishes missing encryption keys', async () => {
  const unavailable = () => new Response(null, { status: 503 })
  const metadata = () => Response.json({}, { headers: { 'X-AT-Sync-Revision': 'revision' } })
  const retry = await unlock(metadata(), unavailable(), metadata(), Response.json([]))
  assert.deepEqual(retry.paths, [info, keys, info, keys])
  assert.match(retry.status, /Sync Now/)
  const failed = await unlock(new TypeError('private'), new TypeError('private'))
  assert.deepEqual(failed.paths, [info, info])
  assert.match(failed.status, /connection/)
  const busy = await unlock(new Response(null, { status: 503, headers: { 'Retry-After': '60' } }))
  assert.deepEqual(busy.paths, [info])
  assert.match(busy.status, /Wait/)
})
