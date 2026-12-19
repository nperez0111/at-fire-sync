// Line-delimited request bridge for run_syncstorage.py. No listening socket or external PDS.
import { initialized } from '../../support/generation.ts'
import { createInterface } from 'node:readline'
import { random } from '../../../src/core/crypto.ts'
import { Store } from '../../../src/core/store.ts'
import { testApp, testDevice } from '../../support/app.ts'

const origin = 'https://storage.example.org'
const db = new Store(':memory:')
const spaces = new Map<string, Map<string, unknown>>()
const fixture = () =>
  testApp(db, origin, {
    getRemote: async (_, did) => {
      const records = spaces.get(did)!
      return async (op, args) => {
        if (op === 'getSpace')
          return { space: args.space, policy: { $type: 'com.atproto.personalspace.policy' } }
        if (op === 'getRecord') return records.get(String(args.rkey)) ?? null
        if (op !== 'applyWrites') throw new Error(op)
        for (const { rkey, value } of args.writes as { rkey: string; value?: object }[]) {
          if (value) records.set(rkey, { value })
          else records.delete(rkey)
        }
      }
    },
  })

for await (const line of createInterface({ input: process.stdin })) {
  const { path, method, headers, body } = JSON.parse(line)
  if (!path) {
    const did = 'did:plc:' + random().slice(0, 24)
    const kid = '1700000000000-abcdefghijklmnopqrstuv'
    spaces.set(did, initialized(did, kid))
    const issue = await testDevice(db, origin, did, kid)
    const token = await issue()
    console.log(JSON.stringify({ ...token, did, kid, origin }))
    continue
  }
  // Upstream's batch collision loops send hundreds of requests without pacing.
  // Share the DB and Space but isolate HTTP admission (tested in admission.test.ts).
  const response = await fixture().request(path, { method, headers, body: body || undefined })
  console.log(
    JSON.stringify({
      status: response.status,
      headers: [...response.headers],
      body: await response.text(),
    }),
  )
}
