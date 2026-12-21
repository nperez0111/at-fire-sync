import assert from 'node:assert/strict'
import { onTestFinished, vi } from 'vitest'
import { withSyncLock } from '../../../src/account/transaction.ts'
import type { Store } from '../../../src/core/store.ts'
import { testStore } from '../../support/store.ts'
import { collection, ref } from '../../../src/space/personal.ts'
import type { Call } from '../../../src/space/remote.ts'
import { browserCookie } from '../../support/app.ts'
import { space } from '../../support/space.ts'

export const did = 'did:plc:abcdefghijklmnopqrstuvwx'
export const kid = '1700000000000-abcdefghijklmnopqrstuv'
export const origin = 'https://second.example'
export const settingsPaths = ['/api/settings', '/api/settings/clients', '/api/settings/account']
export const unavailable = { spaceIssue: 'unavailable' }

export async function signedIn() {
  const db = testStore()
  return { db, headers: { cookie: await browserCookie(db, did) } }
}

export function fakeClock() {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

export async function whileSyncLocked(db: Store, run: () => Promise<void>) {
  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const lock = withSyncLock(db, did, async () => {
    held.resolve()
    await release.promise
  })
  try {
    await held.promise
    await run()
  } finally {
    release.resolve()
    await lock
  }
}

export function paginatedSpace() {
  const remote = space(did, kid)
  const operations: string[] = []
  const uri = (key: string) => `${ref(did)}/${did}/${collection}/${key}`
  const read: Call = async (op, args) => {
    operations.push(op)
    if (op !== 'listRecords') return remote.call(op, args)
    assert.equal(args.excludeValues, true)
    const names = ['generation', ...remote.records.keys()]
      .sort()
      .reverse()
      .filter((key) => !args.cursor || uri(key) < String(args.cursor))
      .slice(0, Number(args.limit))
    return {
      records: names.map((rkey) => ({ collection, rkey, cid: 'fixture' })),
      cursor: names.length === args.limit ? uri(names.at(-1)!) : undefined,
    }
  }
  const pages = (start = 0) => operations.slice(start).filter((op) => op === 'listRecords').length
  return { ...remote, operations, read, pages }
}

export function assertReadOnly(operations: string[]) {
  assert.ok(operations.every((op) => ['getSpace', 'getRecord', 'listRecords'].includes(op)))
}
