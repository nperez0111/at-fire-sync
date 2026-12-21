import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'vitest'
import { Postgres } from '../../../src/core/persistence.ts'
import { remote } from '../../../src/space/remote.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'

function fixture() {
  const db = new Postgres('postgres://localhost/unused', () => {})
  const client = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [{ ok: true }] }),
    release() {},
  })
  // Exercise the real session and nested lock scopes without opening a socket.
  db.init = async () => {}
  Object.assign(db['locks'], { connect: async () => client })
  const requests: AbortSignal[] = []
  let restores = 0
  const oauth = {
    async restore() {
      restores++
      return {
        did,
        async fetchHandler(_: string, { signal }: { signal: AbortSignal }) {
          requests.push(signal)
          if (requests.length === 1) return Response.json({})
          return new Promise(() => {})
        },
      }
    },
  } as unknown as Parameters<typeof remote>[0]
  return {
    db,
    requests,
    restores: () => restores,
    disconnect: () => client.emit('error', new Error('disconnected')),
    getRemote: () => remote(oauth, did, db.checkLock()),
  }
}

test('disconnect aborts an outstanding batch and fences later writes and recovery reads', async () => {
  const { db, requests, getRemote, disconnect } = fixture()
  try {
    let checked = false
    await assert.rejects(
      db.locked('link', () =>
        db.locked('sync', async () => {
          const call = await getRemote()
          await call('applyWrites', {})
          const pending = call('applyWrites', {})
          disconnect()
          assert.equal(requests[1].aborted, true)
          await assert.rejects(pending, { status: 503 })
          await assert.rejects(call('applyWrites', {}), { status: 503 })
          await assert.rejects(call('getRecord', {}), { status: 503 })
          assert.throws(getRemote, /advisory lock lost/)
          assert.equal(requests.length, 2)
          checked = true
        }),
      ),
      /advisory lock lost/,
    )
    assert.ok(checked)
  } finally {
    await db.close()
  }
})

test('a remote cannot outlive its own scope even when the parent session is healthy', async () => {
  const { db, requests, restores, getRemote } = fixture()
  try {
    await db.locked('link', async () => {
      const parent = await getRemote()
      const stale = await db.locked('sync', getRemote)
      await assert.rejects(stale('applyWrites', {}), { status: 503 })
      assert.equal(requests.length, 0)
      await parent('getRecord', {})
      assert.equal(restores(), 2)
    })
  } finally {
    await db.close()
  }
})
