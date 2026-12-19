import { createSyncStorage, SyncConflictError } from '../../packages/client/index.ts'
import { importRecoveryKey } from '../../packages/client/crypto.ts'
import { derive } from './keys.js'
import { spaceError } from './space-error.ts'

class ReadFailure extends Error {}

async function decode(current, name, record) {
  const { payload, ...metadata } = record
  try {
    const value =
      name === 'meta'
        ? JSON.parse(payload)
        : name === 'crypto'
          ? await current.decryptCrypto(record)
          : await current.local.decrypt(name, record)
    return { ...metadata, value }
  } catch {
    return { ...record, error: 'Could not decode or verify this record.' }
  }
}

export function createExplorer({ did, keyId, accountBinding }, update) {
  let session
  let timeout

  function dispose() {
    clearTimeout(timeout)
    session?.controller.abort()
    session = undefined
  }

  function lock(message = '') {
    dispose()
    update({ message })
  }

  async function open(value) {
    if (session) return
    const recoveryKey = value.trim()
    const match = /^(\d{13})-([\w-]{86})$/.exec(recoveryKey)
    if (!match) return lock('Enter the complete recovery key.')
    const controller = new AbortController()
    const { signal } = controller
    session = { controller, busy: true }
    timeout = setTimeout(() => lock('Locked after 15 minutes.'), 900000)
    update({ busy: true, message: 'Opening your Space…' })
    try {
      const { kid, proof } = await derive(match)
      signal.throwIfAborted()
      if (keyId && kid !== keyId) return lock('This key doesn’t match the connected account.')
      const storage = createSyncStorage({
        did,
        keyId: kid,
        async request(path, init) {
          if (init.method !== 'GET') throw Error('Read only')
          const response = await fetch('/settings/records' + path, {
            ...init,
            redirect: 'error',
            mode: 'same-origin',
            headers: {
              'x-account-binding': accountBinding,
              'x-sync-key-id': kid,
              'x-sync-proof': proof,
            },
          })
          if (
            !response.ok &&
            response.status !== 412 &&
            !(response.status === 404 && path.startsWith('/storage/crypto/'))
          ) {
            const reason = await spaceError(response)
            throw new ReadFailure(
              reason ?? `Your Space returned HTTP ${response.status} while reading records.`,
            )
          }
          return response
        },
      })
      const { openKeys, decryptCrypto } = await importRecoveryKey(recoveryKey)
      signal.throwIfAborted()
      session = { controller, storage, kid, openKeys, decryptCrypto }
      await show('refresh')
    } catch {
      if (!signal.aborted) lock('Couldn’t open this recovery key.')
    }
  }

  async function show(action, name = session?.name || '') {
    const current = session
    if (!current || current.busy) return
    const {
      storage,
      kid,
      openKeys,
      controller: { signal },
    } = current
    function display(message, busy = false) {
      current.busy = busy
      update({
        names: current.names,
        name: current.name,
        json: current.json,
        more: !!current.cursor,
        message,
        busy,
      })
    }
    for (let attempt = 0; ; attempt++) {
      const fresh = action === 'refresh' || attempt > 0
      if (action !== 'append' || fresh) {
        current.rows = []
        current.cursor = current.json = undefined
      }
      current.name = name
      if (!name && !fresh) return display('')
      display(fresh ? 'Refreshing your Space…' : 'Reading records…', true)
      try {
        if (fresh) {
          const snapshot = await storage.open(kid, { signal })
          const keys = (await snapshot.getMany('crypto', ['keys'], { signal })).get('keys')
          signal.throwIfAborted()
          if (!keys) return lock('No encryption keys found. Sync Firefox first, then try again.')
          const local = await openKeys(keys).catch(() => {
            throw new ReadFailure(
              'The encryption keys in your Space failed verification. Check the account and saved key before continuing.',
            )
          })
          signal.throwIfAborted()
          current.snapshot = snapshot
          current.local = local
          // Reading crypto/keys confirms the collection even if the summary omits it.
          current.names = [...new Set([...snapshot.collections.keys(), 'crypto'])].sort()
          if (!name || !current.names.includes(name)) {
            current.name = ''
            return display(
              name
                ? 'This collection is no longer available.'
                : 'Select a collection to show its JSON, newest changes first.',
            )
          }
        }
        const { snapshot, rows, cursor } = current
        const page = await snapshot.page(name, { cursor, limit: 25, signal })
        for (const record of page.items) {
          signal.throwIfAborted()
          rows.push(await decode(current, name, record))
        }
        signal.throwIfAborted()
        current.cursor = page.next
        current.json = JSON.stringify(rows, null, 2)
        return display(
          rows.length
            ? `${attempt ? 'Space changed. Showing the latest records. ' : ''}${rows.length} ${rows.length === 1 ? 'record' : 'records'} loaded${page.next ? '' : ' · End of collection'}${name === 'meta' ? ' · unencrypted metadata' : ''}`
            : 'No records in this collection.',
        )
      } catch (error) {
        if (signal.aborted) return
        if (!(error instanceof SyncConflictError)) {
          return lock(
            error instanceof ReadFailure
              ? error.message
              : 'The records request failed before a valid response arrived. Try again.',
          )
        }
        if (attempt === 2) {
          current.names ??= []
          return display('Your Space is still changing. Select Refresh to try again.')
        }
      }
    }
  }
  return { open, show, lock, dispose }
}
