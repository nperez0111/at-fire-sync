import { importRecoveryKey, SyncConflictError } from '../../../packages/client/index.ts'
import { BookmarkReadError, bookmarkSource, openBookmarkSnapshot } from '../bookmark-source.ts'
import { spaceError } from '../space-error.ts'
import { derive } from '../keys.js'
import { unlock } from '../passkey.js'
import { sample, sampleZen } from '../bookmark-sample.js'
import { zenSource } from '../zen-source.ts'
import { controller } from './controller.js'

const lifetime = 15 * 60 * 1000
const expired = 'Locked after 15 minutes. Unlock to continue.'
const signedOut = 'Your sign-in changed. Reload this page to continue.'

export function createSession({ did, accountBinding, keyId }, update) {
  let active
  function dispose() {
    active?.abort()
    active = undefined
  }
  function lock(status = '') {
    dispose()
    update({ state: { status } })
  }
  function demo() {
    active = new AbortController()
    const open = sample()
    return controller(
      {
        demo: true,
        open,
        loadZen: sampleZen(),
        async load() {
          const api = await open()
          return { api, rows: api.scan(), unreadable: 0, hasZen: true }
        },
      },
      active.signal,
      update,
    ).reload()
  }
  function monitor(signal) {
    const deadline = Date.now() + lifetime
    const timer = setTimeout(() => lock(expired), lifetime)
    signal.onabort = () => clearTimeout(timer)
    const checkTime = () => {
      if (!signal.aborted && Date.now() >= deadline) lock(expired)
    }
    addEventListener('focus', checkTime, { signal })
    document.addEventListener(
      'visibilitychange',
      async () => {
        checkTime()
        if (signal.aborted || document.hidden) return
        try {
          const response = await fetch('/settings/records/session', {
            signal,
            cache: 'no-store',
            mode: 'same-origin',
            redirect: 'error',
            headers: { 'x-account-binding': accountBinding },
          })
          if (!signal.aborted && response.status === 403) lock(signedOut)
        } catch {
          // Offline tabs still expire locally. Every Space request rechecks the session.
        }
      },
      { signal },
    )
  }

  function source(kid, proof, recoveryKey, signal, progress) {
    function options(scope) {
      return {
        did,
        keyId: kid,
        async request(path, init) {
          signal.throwIfAborted()
          const response = await fetch('/settings/records' + path, {
            ...init,
            signal,
            redirect: 'error',
            mode: 'same-origin',
            headers: {
              ...init.headers,
              'x-account-binding': accountBinding,
              'x-sync-key-id': kid,
              'x-sync-proof': proof,
              'x-bookmark-library': scope,
            },
          })
          if (!response.ok && response.status !== 412) {
            const message = await spaceError(response)
            signal.throwIfAborted()
            if (response.status === 403 || response.status === 401) lock(message ?? signedOut)
            else if (init.method === 'GET') {
              if (message) throw new BookmarkReadError(message)
              if (response.status === 409)
                throw new BookmarkReadError(
                  'Couldn’t verify your Firefox Space (409). Check that you’re using the same account and server as Firefox. If this continues, contact your administrator.',
                )
            }
          }
          return response
        },
      }
    }
    const openSnapshot = () => openBookmarkSnapshot(options('1'), recoveryKey, signal)
    return {
      loadZen: zenSource(options('zen'), recoveryKey, signal),
      load: bookmarkSource(openSnapshot, signal, (loaded, total) => {
        if (!signal.aborted)
          progress(
            `Loading bookmarks… ${loaded.toLocaleString()}${total ? ` of ${total.toLocaleString()}` : ''}`,
          )
      }),
      open: async () => (await openSnapshot()).client.bookmarks,
    }
  }

  async function open(recoveryKey, account) {
    if (active) return
    active = new AbortController()
    const { signal } = active
    monitor(signal)
    update({ state: { opening: true, status: 'Opening bookmarks…' } })
    let reading = false
    try {
      if (account) recoveryKey = await unlock(account)
      signal.throwIfAborted()
      let match = /^(\d{13})-([\w-]{86})$/.exec(recoveryKey)
      if (!match) return lock('Enter the complete recovery key.')
      const { kid, proof } = await derive(match)
      if (signal.aborted) return
      if (keyId && kid !== keyId) return lock('This key doesn’t match the connected account.')
      const root = await importRecoveryKey(recoveryKey)
      recoveryKey = match = undefined
      signal.throwIfAborted()
      reading = true
      const data = source(kid, proof, root, signal, (message) => actions.progress(message))
      const actions = controller(data, signal, update)
      await actions.reload()
    } catch (error) {
      if (signal.aborted) return
      if (!reading && account)
        return lock('Passkey unavailable or cancelled. Try again or use your recovery key.')
      if (error instanceof SyncConflictError)
        return lock('Firefox is updating your bookmarks. Try again when syncing finishes.')
      if (error instanceof BookmarkReadError) return lock(error.message)
      lock(
        'Couldn’t read your bookmark data. Reload this page and try again. If this continues, contact your administrator.',
      )
    }
  }

  return { lock, dispose, open, demo }
}
