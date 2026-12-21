import { hash } from '../../../src/core/crypto.ts'
import type { Call } from '../../../src/space/remote.ts'
import { browserCookie, pageHeaders, testApp } from '../../support/app.ts'
import { space } from '../../support/space.ts'
import { testStore } from '../../support/store.ts'

export const did = 'did:plc:abcdefghijklmnopqrstuvwx'
export const origin = 'https://sync.example.org'
export const keyId = '1700000000000-' + 'a'.repeat(22)
export const proof = hash('proof')
export const path = '/api/bookmarks'

export async function bookmarkApp(kid = keyId, host = origin) {
  const db = testStore()
  const pds = space(did, kid)
  const operations: string[] = []
  let remote = pds.call
  const app = testApp(db, host, {
    getRemote: async () => async (op, args, missing, signal) => {
      operations.push(op)
      return remote(op, args, missing, signal)
    },
  })
  const page = pageHeaders(host, did, await browserCookie(db, did))
  const sync = { 'x-sync-key-id': kid, 'x-sync-proof': proof }
  return {
    db,
    pds,
    app,
    page,
    sync,
    operations,
    override(call: Call) {
      remote = call
    },
  }
}

export async function libraryWriter(library: '1' | 'zen') {
  const { app, pds, page, sync } = await bookmarkApp()
  const headers = {
    ...page,
    ...sync,
    'content-type': 'application/json',
    'x-bookmark-library': library,
  }
  async function revision() {
    const info = await app.request(path + '/info/collections', { headers })
    return '?revision=' + info.headers.get('x-at-sync-revision')
  }
  const post = (target: string, body: string, extra = {}) =>
    app.request(path + '/' + target, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body,
    })
  return { pds, revision, post }
}
