// Deterministic opaque records. Measures JSON bodies, not HTTP/TLS overhead.
import { marker } from './generation.ts'
import { hash } from '../src/core/crypto.ts'
import { open } from '../src/space/publish.ts'
import type { Call } from '../src/space/remote.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const records = new Map<string, unknown>()
const generation = marker(did, 'benchmark')
records.set('generation', generation)
const latency = Number(process.env.PDS_LATENCY_MS ?? 0)
let calls = 0,
  read = 0,
  written = 0
const call: Call = async (op, args) => {
  calls++
  if (latency) await new Promise((resolve) => setTimeout(resolve, latency))
  if (op === 'applyWrites') {
    written += Buffer.byteLength(JSON.stringify(args))
    for (const { rkey, value } of args.writes as { rkey: string; value?: object }[]) {
      if (value) records.set(rkey, { value })
      else records.delete(rkey)
    }
    return {}
  }
  const result =
    op === 'getSpace'
      ? { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
      : (records.get(String(args.rkey)) ?? null)
  read += Buffer.byteLength(JSON.stringify(result))
  return result
}

for (const phase of ['initial', 'unchanged', 'edit']) {
  calls = read = written = 0
  const start = performance.now()
  const store = await open(call, did, 'benchmark', generation.value.digest)
  if (phase === 'initial') {
    store.state.modified = 1
    for (const [name, n] of [
      ['history', 3400],
      ['bookmarks', 500],
    ] as const) {
      const items = Object.fromEntries(
        Array.from({ length: n }, (_, i) => {
          const id = name + i
          return [':' + id, { id, modified: 1, payload: hash(id).repeat(20) }]
        }),
      )
      store.state.collections[':' + name] = { modified: 1, items }
    }
    await store.commit()
  }
  if (phase === 'edit') {
    const bookmarks = store.state.collections[':bookmarks']
    const item = bookmarks.items[':bookmarks250']
    store.state.modified = bookmarks.modified = item.modified = 2
    item.payload = hash('edited').repeat(20)
    await store.commit()
  }
  console.log({ phase, calls, read, written, ms: Math.round(performance.now() - start) })
}
