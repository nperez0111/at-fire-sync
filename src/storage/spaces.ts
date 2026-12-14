import { check } from '../core/validation.ts'
import { hash, random } from '../core/crypto.ts'
import { object, type Snapshot } from './snapshot.ts'
import { encode, remember, restore, profileBytes, manifestBytes } from './manifest.ts'
import type { Call } from './remote.ts'
export { remote } from './remote.ts'
export type { Item, Snapshot } from './snapshot.ts'

const type = process.env.SPACE_TYPE || 'com.nickthesick.at-fire-sync.space'
export const collection = type.slice(0, type.lastIndexOf('.')) + '.snapshot'
const policy = 'com.atproto.personalspace.policy'
export const scope = `atproto space:${type}?skey=firefox&collection=${collection}&manage=create`

export function ref(did: string) {
  return `at:space/${did}/${type}/firefox`
}
export async function personal(call: Call, did: string, create = false) {
  const space = ref(did)
  let result = await call('getSpace', { space }, 'SpaceNotFound')
  const created = !result && create
  if (created) {
    await call('createSpace', { spaceType: type, skey: 'firefox', policy: { $type: policy } })
    result = await call('getSpace', { space })
  }
  check(result?.space === space && result.policy?.$type === policy, 403)
  return created
}

function write(op: string, rkey: string, value?: object) {
  return {
    $type: `com.atproto.space.applyWrites#${op}`,
    collection,
    rkey,
    ...(value ? { value: { $type: collection, ...value } } : {}),
  }
}

export async function readSnapshot(
  get: (rkey: string) => Promise<any>,
  key: string,
  namespace?: string,
) {
  const head = await get(key)
  // Every first publish creates its guard in the same transaction. Losing
  // just the head must not make an established account look brand new.
  const prefix = `chunk-${key.slice(5)}-`
  if (!head) {
    check(!(await get(`${key}-1`)), 503)
    const state: Snapshot = { modified: 0, collections: {} }
    return { head, version: 0, prefix, state, refs: new Map<string, string>(), bytes: 0 }
  }
  const { version } = head
  check(
    head.format === 2 &&
      Number.isSafeInteger(version) &&
      version > 0 &&
      typeof head.prefix === 'string' &&
      /^[a-f0-9]{64}$/.test(head.prefix) &&
      head.count === undefined,
    503,
  )
  const snapshot = await restore(head.manifest, head.digest, (ref) => get(prefix + ref), namespace)
  return { head, version, prefix, ...snapshot }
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
  const namespace = `${repo.space}/${key}/`
  const { head, state, version, prefix, refs, bytes } = await readSnapshot(get, key, namespace)
  const usage = {
    bytes,
    limit: profileBytes,
    manifest: Buffer.byteLength(head?.manifest ?? ''),
    manifestLimit: manifestBytes,
  }
  const apply = (writes: ReturnType<typeof write>[]) => call('applyWrites', { ...repo, writes })
  async function collect(keys: string[]) {
    while (keys.length) {
      try {
        await apply(keys.splice(0, 80).map((k) => write('delete', k)))
      } catch {
        // Cleanup is best effort; never turn a confirmed commit into a failure.
        return
      }
    }
  }
  async function commit() {
    check(Number.isSafeInteger(version + 1), 503)
    const { data, added, live, bytes } = encode(state, refs)
    const retired: string[] = []
    for (const [digest, ref] of refs) if (!live.has(digest)) retired.push(prefix + ref)
    const chunks = Array.from(added, ([ref, content]) => write('create', prefix + ref, { content }))
    const next = {
      format: 2,
      version: version + 1,
      prefix: random(),
      manifest: data,
      digest: hash(data),
    }
    // Leave room for the manifest, guard and deletes under the 1 MB JSON cap.
    const staged: string[] = []
    while (chunks.length > 13) {
      const batch = chunks.splice(0, 14)
      const keys = batch.map((w) => w.rkey)
      try {
        await apply(batch)
      } catch (error) {
        // No publish was attempted. Separate the uncertain batch: deleting
        // missing records may fail atomically, leaving earlier batches behind.
        await collect(staged)
        await collect(keys)
        throw error
      }
      staged.push(...keys)
    }
    const writes = [
      write('create', `${key}-${version + 1}`, { version: version + 1 }),
      ...chunks,
      write(head ? 'update' : 'create', key, next),
      ...retired.splice(0, 80).map((k) => write('delete', k)),
    ]
    try {
      await apply(writes)
    } catch (error) {
      // The PDS may have committed the transaction before losing the response.
      const current = await get(key).catch(() => null)
      if (!current || !Object.entries(next).every(([field, value]) => current[field] === value)) {
        // A different winner at exactly this revision fences our upload.
        // Otherwise the commit may still be pending or already superseded.
        if (current?.version === next.version && current.prefix !== next.prefix)
          await collect(staged)
        throw error
      }
    }
    usage.bytes = bytes
    usage.manifest = Buffer.byteLength(data)
    for (const [ref, content] of added) remember(namespace + ref, content)
    await collect(retired)
  }
  return {
    state,
    commit,
    owner: did,
    usage,
    revision: `${version}:${head?.prefix ?? ''}:${head?.digest ?? ''}`,
  }
}
