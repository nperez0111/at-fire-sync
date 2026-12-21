// One-shot rehearsal on an empty disposable Space. Never use a migration DB.
import { random } from '../src/core/crypto.ts'
import { keys } from '../src/core/keys.ts'
import { Store } from '../src/core/store.ts'
import { check, https } from '../src/core/validation.ts'
import { oauthClient } from '../src/oauth/client.ts'
import { requireSpaceGrant } from '../src/oauth/preflight.ts'
import { collection, personal, ref, scope } from '../src/space/personal.ts'
import { remote, type Call } from '../src/space/remote.ts'

function write(op: 'create' | 'update' | 'delete', rkey: string, version = 1) {
  return {
    $type: `com.atproto.space.applyWrites#${op}`,
    collection,
    rkey,
    ...(op === 'delete' ? {} : { value: { $type: collection, version } }),
  }
}

export async function rehearse(
  did: string,
  call: Call,
  apply: (writes: ReturnType<typeof write>[]) => Promise<boolean>,
) {
  const repo = { space: ref(did), repo: did, collection }
  const empty = async () => {
    const page = await call('listRecords', { ...repo, limit: 1, excludeValues: true })
    check(Array.isArray(page.records) && !page.records.length && !page.cursor)
  }
  await personal(call, did)
  await empty()
  const id = 'probe-' + random()
  const [head, guard, left, right] = ['head', 'guard', 'left', 'right'].map((k) => `${id}-${k}`)
  const verify = async (versions: number[]) => {
    for (const [i, rkey] of [head, guard, left, right].entries()) {
      const record = await call('getRecord', { ...repo, rkey }, 'RecordNotFound')
      check(versions[i] ? record?.value?.version === versions[i] : record === null)
    }
  }
  check(await apply([write('create', head), write('create', guard)]))
  for (const invalid of [write('delete', right), write('update', right), write('create', guard)]) {
    // Both sides of the invalid operation must be absent from the result.
    check(!(await apply([write('update', head, 9), invalid, write('create', left)])))
    await verify([1, 1, 0, 0])
  }
  const rotate = (key: string, version: number) =>
    apply([write('delete', guard), write('create', key), write('update', head, version)])
  const [a, b] = await Promise.all([rotate(left, 2), rotate(right, 3)])
  check(a !== b)
  const expected = a ? [2, 0, 1, 0] : [3, 0, 0, 1]
  await verify(expected)
  check(!(await rotate(a ? right : left, 4)))
  await verify(expected)
  check(await apply([write('delete', a ? left : right), write('delete', head)]))
  await empty()
}

async function main() {
  const { DISPOSABLE_DID: did, DB, ORIGIN } = process.env
  check(
    did &&
      DB &&
      DB.startsWith('/') &&
      !process.env.DATABASE_URL &&
      process.env.SYNC_OFFLINE === 'yes',
  )
  const db = new Store(DB)
  try {
    check(await db.get(keys.oauthSigningKey))
    check(!(await db.get(keys.link(did))))
    const oauth = await oauthClient(db, https(ORIGIN ?? ''), scope)
    const session = await oauth.restore(did)
    check(session.did === did)
    await requireSpaceGrant(session)
    const call = await remote({ restore: async () => session }, did)
    await rehearse(did, call, async (writes) => {
      const response = await session.fetchHandler('/xrpc/com.atproto.space.applyWrites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ space: ref(did), repo: did, writes }),
        signal: AbortSignal.timeout(15000),
      })
      if (response.ok) {
        await response.body?.cancel()
        return true
      }
      check(response.status === 400 || response.status === 409)
      const { error } = (await response.json()) as { error: string }
      const duplicate = writes[1]?.$type.endsWith('#create') && writes[0].$type.endsWith('#update')
      check(error === (duplicate ? 'RecordAlreadyExists' : 'RecordNotFound'))
      console.log('rejected', response.status, error)
      return false
    })
    console.log('Guard checks passed; verify deployment topology separately.')
  } finally {
    await db.close()
  }
}

if (import.meta.main)
  await main().catch(() => {
    console.error(
      'Inconclusive or unsafe provider. Stop; inspect the disposable account before retrying.',
    )
    process.exitCode = 1
  })
