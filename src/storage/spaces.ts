import { check, hash, random } from '../core/shared.ts'
import { object, decode, type Snapshot } from './snapshot.ts'
import type { Call } from './remote.ts'
export { remote } from './remote.ts'
export type { Item, Snapshot } from './snapshot.ts'

const type = process.env.SPACE_TYPE || 'app.atfirefox.sync.space'
const collection = type.slice(0, type.lastIndexOf('.')) + '.snapshot'
const policy = 'com.atproto.personalspace.policy'
export const scope = `atproto space:${type}?skey=firefox&collection=${collection}&manage=create`

function ref(did: string) {
  return `at:space/${did}/${type}/firefox`
}
export async function personal(call: Call, did: string, create = false) {
  const space = ref(did)
  let result = await call('getSpace', { space }, 'SpaceNotFound')
  if (!result && create) {
    await call('createSpace', { spaceType: type, skey: 'firefox', policy: { $type: policy } })
    result = await call('getSpace', { space })
  }
  check(result?.space === space && result.policy?.$type === policy, 403)
}

function write(op: string, rkey: string, value?: object) {
  return {
    $type: `com.atproto.space.applyWrites#${op}`,
    collection,
    rkey,
    ...(value ? { value: { $type: collection, ...value } } : {}),
  }
}

async function readSnapshot(get: (rkey: string) => Promise<any>, key: string) {
  const head = await get(key)
  const version = head?.version ?? 0
  const count = head?.count ?? 0
  check(
    !head ||
      (Number.isSafeInteger(version) &&
        version > 0 &&
        Number.isInteger(count) &&
        count > 0 &&
        count <= 80 &&
        typeof head.prefix === 'string' &&
        /^[a-f0-9]{64}$/.test(head.prefix) &&
        typeof head.digest === 'string' &&
        /^[\w-]{43}$/.test(head.digest)),
    503,
  )
  let state: Snapshot = { modified: 0, collections: {} }
  if (head) {
    let data = ''
    for (let i = 0; i < count; i++) {
      const part = await get(`${head.prefix}-${i}`)
      check(
        typeof part?.content === 'string' &&
          part.content.length > 0 &&
          part.content.length <= 64000,
        503,
      )
      data += part.content
    }
    check(hash(data) === head.digest, 503)
    state = decode(data)
  }
  return { head, state, version, count }
}

// Large snapshots stage unreferenced chunks before atomically replacing the
// head. A create-only revision guard fences competing writers.
export async function open(call: Call, did: string, kid: string) {
  await personal(call, did)
  const repo = { space: ref(did), repo: did }
  const key = 'head-' + hash(kid)
  const get = async (rkey: string) => {
    const record = await call('getRecord', { ...repo, collection, rkey }, 'RecordNotFound')
    if (record === null) return null
    check(object(record?.value), 503)
    return record.value
  }
  const { head, state, version, count } = await readSnapshot(get, key)
  async function commit() {
    check(Number.isSafeInteger(version + 1), 503)
    const raw = Buffer.from(JSON.stringify(state))
    check(raw.length <= 3840000, 413)
    const data = raw.toString('base64')
    const parts = data.match(/.{1,64000}/g)!
    const prefix = random()
    const chunks = parts.map((content, i) => write('create', `${prefix}-${i}`, { content }))
    // Reference PDS limits applyWrites JSON to 1,000,000 bytes.
    while (chunks.length > 14) await call('applyWrites', { ...repo, writes: chunks.splice(0, 14) })
    const next = { version: version + 1, prefix, count: parts.length, digest: hash(data) }
    const writes = [
      write('create', `${key}-${version + 1}`, { version: version + 1 }),
      ...chunks,
      write(head ? 'update' : 'create', key, next),
    ]
    if (head) {
      for (let i = 0; i < count; i++) writes.push(write('delete', `${head.prefix}-${i}`))
    }
    try {
      await call('applyWrites', { ...repo, writes })
    } catch (error) {
      // The PDS may have committed the transaction before losing the response.
      const current = await get(key).catch(() => null)
      if (!current || !Object.entries(next).every(([field, value]) => current[field] === value))
        throw error
    }
  }
  return {
    state,
    commit,
    owner: did,
    revision: `${version}:${head?.prefix ?? ''}:${head?.digest ?? ''}`,
  }
}
