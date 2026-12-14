import { keys } from '../src/core/keys.ts'
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { hash, mac, random } from '../src/core/crypto.ts'
import { Store } from '../src/core/store.ts'
import { now } from '../src/core/time.ts'
import { deviceId } from '../src/firefox/grants.ts'
import { androidClient } from '../src/firefox/identity.ts'
import { createLink } from '../src/firefox/link.ts'
import { trackGrant } from '../src/firefox/registry.ts'
import { issueForDevice } from '../src/firefox/tokens.ts'
import * as spaces from '../src/space/publish.ts'
import { browserCookie, testApp } from './app.ts'

const did = 'did:plc:abcdefghijklmnopqrstuvwx'
const origin = 'https://storage.example.org'
const refresh = 'a'.repeat(64)
const session = 'b'.repeat(64)
const grant = hash(refresh)
const id = deviceId(grant)

// Drain the in-memory handlers' microtasks while the remote commit is paused.
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

for (const path of [
  '/settings/disconnect',
  '/v1/session/destroy',
  '/v1/account/device/destroy',
  '/v1/oauth/destroy',
]) {
  test(`${path} waits for a pending commit and fences queued storage`, async () => {
    const db = new Store(':memory:')
    const app = testApp(db, origin, { getRemote: async () => async () => null })
    const link = createLink(db, did, origin, '1700000000000-abcdefghijklmnopqrstuv', hash('proof'))
    const root = keys.mobileRefresh(grant)
    db.set(root, {
      did,
      binding: hash(link.secret),
      sessionId: hash(session),
      clientId: androidClient,
    })
    db.set(keys.mobileSession(hash(session)), grant)
    trackGrant(db, did, grant, true)
    const token = issueForDevice({ db, origin }, link, root)
    function write() {
      const url = `/1.5/${token.uid}/storage/tabs/a`
      const ts = now()
      const nonce = random()
      const signature = mac(
        token.key,
        `hawk.1.header\n${ts}\n${nonce}\nPUT\n${url}\nstorage.example.org\n443\n\n\n`,
      )
      const authorization = `Hawk id="${token.id}", ts="${ts}", nonce="${nonce}", mac="${signature}"`
      return app.request(url, {
        method: 'PUT',
        headers: { authorization },
        body: JSON.stringify({ payload: 'data' }),
      })
    }

    let release!: () => void
    const pending = new Promise<void>((resolve) => (release = resolve))
    const commit = vi.fn(() => pending)
    const open = vi.spyOn(spaces, 'open').mockResolvedValue({
      state: { modified: 0, collections: {} },
      owner: did,
      revision: '',
      usage: { bytes: 0, limit: 100, manifest: 0, manifestLimit: 100 },
      commit,
    })
    try {
      const active = write()
      await nextTurn()
      assert.equal(commit.mock.calls.length, 1)
      const settings = path === '/settings/disconnect'
      let acknowledged = false
      const revoke = app
        .request(path, {
          method: 'POST',
          headers: settings
            ? { origin, cookie: browserCookie(db, did) }
            : {
                authorization: `Bearer ${path === '/v1/session/destroy' ? 'fxs_' + session : refresh}`,
              },
          body: settings
            ? new URLSearchParams({ id })
            : JSON.stringify({ id, refresh_token: refresh }),
        })
        .then((response) => {
          acknowledged = true
          return response
        })
      await nextTurn()
      const queued = write()
      await nextTurn()
      assert.equal(acknowledged, false)
      assert.ok(db.get(root))
      assert.equal(db.keys(keys.nonce.prefix, keys.nonce.prefix + '~').length, 2)
      release()
      assert.equal((await active).status, 200)
      assert.equal((await revoke).status, settings ? 303 : 200)
      assert.equal((await queued).status, 401)
      assert.equal(open.mock.calls.length, 1)
      assert.equal(db.get(root), undefined)
      assert.equal(db.get(keys.activity(root)), undefined)
    } finally {
      release()
      open.mockRestore()
      db.db.close()
    }
  })
}
