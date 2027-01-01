import * as v from 'valibot'
import { hash, random } from '../core/crypto.ts'
import type { CommitVerification, RemoteFailure } from '../core/log.ts'
import { check } from '../core/validation.ts'
import { emptyManifest, encodeManifest, type Manifest } from './manifest.ts'
import { collection, ref } from './personal.ts'
import { remoteFailure, type Call } from './remote.ts'
import type { Chunks } from './chunks.ts'

function write(op: string, rkey: string, value?: object) {
  return {
    $type: `com.atproto.space.applyWrites#${op}`,
    collection,
    rkey,
    ...(value ? { value: { $type: collection, ...value } } : {}),
  }
}

type Write = ReturnType<typeof write>
export const revisionSchema = v.object({
  version: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  prefix: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
})
type Revision = v.InferOutput<typeof revisionSchema>

function mismatch(
  current: unknown,
  old: Revision,
  next: Revision,
): CommitVerification['verify_revision'] {
  if (!v.is(revisionSchema, current)) return 'other'
  const { version, prefix } = current
  if (version === old.version && prefix === old.prefix) return 'same_previous'
  if (version === next.version)
    return prefix === next.prefix ? 'same_attempt' : 'other_attempt_version'
  return version > next.version ? 'later' : 'other'
}

function fetchTimeout(failure?: RemoteFailure) {
  return failure?.remote_failure === 'fetch' && failure.remote_network === 'timeout'
}

function head(index: Manifest, version: number) {
  const { data, digest } = encodeManifest(index)
  return { format: 3, version, prefix: random(), manifest: data, digest }
}

function guard(key: string, revision: Revision) {
  return `guard-${key.slice(5)}-${revision.prefix}`
}

export function initialWrites(kid: string) {
  const key = 'head-' + hash(kid)
  const initial = head(emptyManifest(), 1)
  return [
    write('create', `${key}-1`, { version: 1 }),
    write('create', guard(key, initial), { version: 1 }),
    write('create', key, initial),
  ]
}

export async function publish(
  call: Call,
  did: string,
  key: string,
  get: (rkey: string, signal?: AbortSignal) => Promise<Record<string, unknown> | null>,
  old: Revision,
  index: Manifest,
  chunks: Chunks,
  detached?: AsyncIterable<string>,
  usage?: { verification?: CommitVerification; cleanup?: { calls: number; incomplete: boolean } },
) {
  const repo = { space: ref(did), repo: did }
  const prefix = `chunk-${key.slice(5)}-`
  const next = head(index, old.version + 1)
  const rotation = [
    write('delete', guard(key, old)),
    write('create', guard(key, next), { version: next.version }),
    write('update', key, next),
  ]
  const size = (writes: Write[]) => Buffer.byteLength(JSON.stringify({ ...repo, writes }))
  const apply = (writes: Write[]) => {
    check(writes.length <= 200 && size(writes) <= 1_000_000, 503)
    return call('applyWrites', { ...repo, writes })
  }

  async function commit(writes: Write[]) {
    try {
      await apply(writes)
    } catch (error) {
      // An absent, different or later head is inconclusive. Another writer
      // could already have inherited our uploads, or this call may be pending.
      const commit = remoteFailure(error)
      const start = performance.now()
      let attempts: 1 | 2 = 1
      async function verify(signal?: AbortSignal) {
        try {
          return { current: await get(key, signal) }
        } catch (cause) {
          return { read: remoteFailure(cause) }
        }
      }
      let result = await verify()
      if (fetchTimeout(commit) && fetchTimeout(result.read)) {
        // Limit additional time under the account lock. Never replay the write.
        attempts = 2
        result = await verify(AbortSignal.timeout(2_000))
      }
      const { current, read } = result
      const expected = { $type: collection, ...next }
      const matches =
        current &&
        Object.keys(current).length === Object.keys(expected).length &&
        Object.entries(expected).every(([k, v]) => current[k] === v)
      // Record before rethrowing: publish returns usage only on success.
      if (usage)
        usage.verification = {
          commit_failure: commit?.remote_failure,
          commit_network: commit?.remote_network,
          commit_status: commit?.remote_status,
          commit_write_error: commit?.remote_write_error,
          commit_ms: commit?.remote_ms,
          verify_outcome:
            current === undefined
              ? 'failed'
              : !current
                ? 'missing'
                : matches
                  ? 'recovered'
                  : 'mismatch',
          verify_revision: current && !matches ? mismatch(current, old, next) : undefined,
          verify_attempts: attempts,
          verify_ms: Math.round(performance.now() - start),
          verify_failure: read?.remote_failure,
          verify_network: read?.remote_network,
          verify_status: read?.remote_status,
        }
      if (!matches) throw error
    }
  }

  const cleanup = { calls: 0, incomplete: false }
  async function collect(refs: Iterable<string> | AsyncIterable<string>) {
    const deadline = performance.now() + 10_000
    const deletes: Write[] = []
    try {
      for await (const id of refs) {
        if (performance.now() >= deadline) {
          cleanup.incomplete = true
          return
        }
        deletes.push(write('delete', prefix + id))
        if (deletes.length === 200) {
          cleanup.calls++
          await apply(deletes.splice(0))
        }
      }
      if (deletes.length) {
        cleanup.calls++
        await apply(deletes)
      }
    } catch {
      // Failed traversal or deletes do not change the commit result.
      cleanup.incomplete = true
    }
  }

  const final = [...rotation]
  const base = size(rotation)
  let bytes = base
  const staged: string[] = []
  for (const [id, content] of chunks.added) {
    const create = write('create', prefix + id, { content })
    const extra = 1 + Buffer.byteLength(JSON.stringify(create))
    if (final.length === 200 || bytes + extra > 1_000_000) {
      const batch = final.splice(rotation.length)
      const ids = batch.map((w) => w.rkey.slice(prefix.length))
      try {
        await apply([write('update', guard(key, old), { version: old.version }), ...batch])
      } catch (error) {
        // No head containing these private keys has been submitted. Separate
        // the possibly absent batch so it cannot block earlier deletions.
        await collect(staged)
        await collect(ids)
        if (usage) usage.cleanup = cleanup
        throw error
      }
      staged.push(...ids)
      bytes = base
    }
    final.push(create)
    bytes += extra
  }
  // Path-copy edits retire unique keys. Include as many as fit without
  // displacing any new data. Detached trees need their old paths intact.
  if (!detached) {
    for (const id of chunks.retired) {
      const remove = write('delete', prefix + id)
      const extra = 1 + Buffer.byteLength(JSON.stringify(remove))
      if (final.length === 200 || bytes + extra > 1_000_000) break
      final.push(remove)
      bytes += extra
      chunks.retired.delete(id)
    }
  }
  await commit(final)
  chunks.remember()
  // Index.refs scans directories before yielding their nodes, and Tree.refs
  // reads child links before yielding the parent. Each batch is safe to drop
  // immediately; retain edited catalog paths until enumeration is finished.
  if (detached) await collect(detached)
  await collect(chunks.retired)
  return { manifest: Buffer.byteLength(next.manifest), cleanup }
}
